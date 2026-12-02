#include <android/log.h>
#include <jni.h>
#include <unistd.h>
#include <algorithm>
#include <chrono>
#include <mutex>
#include <string>
#include <vector>

#include "chat.h"
#include "llama.h"

namespace {

constexpr const char * LOG_TAG = "TaskeroLlama";

std::mutex g_mutex;
bool g_backend_initialized = false;
std::string g_model_path;
llama_model * g_model = nullptr;
llama_context * g_ctx = nullptr;
common_chat_templates_ptr g_templates;
int32_t g_n_ctx = 0;

void androidLogCb(enum ggml_log_level level, const char * text, void *) {
    if (level >= GGML_LOG_LEVEL_WARN && text) {
        __android_log_print(
            level >= GGML_LOG_LEVEL_ERROR ? ANDROID_LOG_ERROR : ANDROID_LOG_WARN,
            LOG_TAG, "%s", text);
    }
}

void throwJavaError(JNIEnv * env, const std::string & msg) {
    jclass cls = env->FindClass("java/lang/RuntimeException");
    if (cls != nullptr) {
        env->ThrowNew(cls, msg.c_str());
    }
}

void releaseEngineLocked() {
    g_templates.reset();
    if (g_ctx != nullptr) {
        llama_free(g_ctx);
        g_ctx = nullptr;
    }
    if (g_model != nullptr) {
        llama_model_free(g_model);
        g_model = nullptr;
    }
    g_model_path.clear();
    g_n_ctx = 0;
}

void stripTagBlock(std::string & s, const std::string & openTag, const std::string & closeTag) {
    size_t start = s.find(openTag);
    while (start != std::string::npos) {
        size_t end = s.find(closeTag, start + openTag.size());
        if (end == std::string::npos) {
            s.erase(start);
            break;
        }
        s.erase(start, (end + closeTag.size()) - start);
        start = s.find(openTag);
    }
}

std::string sanitizeForJniUtf8(const std::string & input) {
    std::string out;
    out.reserve(input.size());
    const unsigned char * p = reinterpret_cast<const unsigned char *>(input.data());
    size_t n = input.size();
    for (size_t i = 0; i < n;) {
        unsigned char c = p[i];
        if (c > 0 && c < 0x80) {
            out.push_back(static_cast<char>(c));
            i += 1;
        } else if ((c & 0xE0) == 0xC0 && i + 1 < n && (p[i + 1] & 0xC0) == 0x80) {
            out.append(reinterpret_cast<const char *>(p + i), 2);
            i += 2;
        } else if ((c & 0xF0) == 0xE0 && i + 2 < n && (p[i + 1] & 0xC0) == 0x80 &&
                   (p[i + 2] & 0xC0) == 0x80) {
            out.append(reinterpret_cast<const char *>(p + i), 3);
            i += 3;
        } else if ((c & 0xF8) == 0xF0 && i + 3 < n) {
            i += 4;
        } else {
            i += 1;
        }
    }
    return out;
}

bool evalTokenSlice(
    llama_context * ctx,
    llama_batch_ext * batch,
    const llama_token * tokens,
    int32_t count,
    llama_pos pos0,
    bool isPrefix,
    bool wantLastLogit) {
    llama_batch_ext_clear(batch);
    for (int32_t i = 0; i < count; ++i) {
        int32_t idx = llama_batch_ext_add_token(batch, 0, tokens[i]);
        if (idx < 0) return false;
        llama_pos p = pos0 + i;
        if (!llama_batch_ext_set_pos(batch, idx, &p)) return false;
    }
    if (wantLastLogit && !llama_batch_ext_set_output_logits(batch, count - 1, true)) {
        return false;
    }
    const int32_t rc = isPrefix
        ? llama_process_prefix(ctx, batch)
        : llama_process(ctx, LLAMA_PROCESS_TYPE_DECODE, batch);
    return rc == 0;
}

std::string formatPromptText(const std::string & rawPrompt, bool disableThinking) {
    if (!g_templates || !common_chat_templates_was_explicit(g_templates.get())) {
        return rawPrompt;
    }
    try {
        common_chat_templates_inputs inputs;
        common_chat_msg msg;
        msg.role = "user";
        msg.content = rawPrompt;
        inputs.messages.push_back(std::move(msg));
        inputs.add_generation_prompt = true;
        inputs.use_jinja = true;
        inputs.enable_thinking = !disableThinking;
        return common_chat_templates_apply(g_templates.get(), inputs).prompt.str();
    } catch (...) {
        return rawPrompt;
    }
}

void ensureModelLoaded(const std::string & modelPath) {
    if (!g_backend_initialized) {
        llama_log_set(androidLogCb, nullptr);
        llama_backend_init();
        g_backend_initialized = true;
    }
    if (g_model != nullptr && g_ctx != nullptr && g_model_path == modelPath) {
        return;
    }
    releaseEngineLocked();

    llama_model_params mparams = llama_model_default_params();
    mparams.n_gpu_layers = 0;
    g_model = llama_model_load_from_file(modelPath.c_str(), mparams);
    if (g_model == nullptr) {
        throw std::runtime_error("Kunne ikke indlæse GGUF-model");
    }

    const int32_t trainedCtx = llama_model_n_ctx_train(g_model);
    g_n_ctx = std::min<int32_t>(1024, std::max<int32_t>(512, trainedCtx > 0 ? trainedCtx : 1024));
    const long cpus = sysconf(_SC_NPROCESSORS_ONLN);
    const int32_t threadsGen = std::max(2, std::min(4, static_cast<int>(cpus > 2 ? cpus - 2 : 2)));
    const int32_t threadsBatch = std::max(threadsGen, std::min(6, static_cast<int>(cpus > 2 ? cpus - 2 : 4)));

    llama_context_params cparams = llama_context_default_params();
    cparams.n_ctx = g_n_ctx;
    cparams.n_threads = threadsGen;
    cparams.n_threads_batch = threadsBatch;
    if (llama_model_is_prefix_lm(g_model)) {
        cparams.n_batch = g_n_ctx;
        cparams.n_ubatch = g_n_ctx;
    } else {
        cparams.n_batch = 512;
        cparams.n_ubatch = 512;
    }

    g_ctx = llama_init_from_model(g_model, cparams);
    if (g_ctx == nullptr) {
        releaseEngineLocked();
        throw std::runtime_error("Kunne ikke oprette GGUF-kontekst (tjek RAM)");
    }
    g_templates = common_chat_templates_init(g_model, "");
    g_model_path = modelPath;
}

}  // namespace

extern "C" JNIEXPORT void JNICALL
Java_dk_taskero_app_LlamaGgufEngine_nativeUnload(JNIEnv *, jobject) {
    std::lock_guard<std::mutex> lock(g_mutex);
    releaseEngineLocked();
}

extern "C" JNIEXPORT void JNICALL
Java_dk_taskero_app_LlamaGgufEngine_nativeLoadModel(
    JNIEnv * env,
    jobject,
    jstring jModelPath) {
    const char * rawPath = env->GetStringUTFChars(jModelPath, nullptr);
    const std::string modelPath(rawPath ? rawPath : "");
    if (rawPath) env->ReleaseStringUTFChars(jModelPath, rawPath);

    std::lock_guard<std::mutex> lock(g_mutex);
    try {
        ensureModelLoaded(modelPath);
    } catch (const std::exception & e) {
        throwJavaError(env, e.what());
    }
}

extern "C" JNIEXPORT jstring JNICALL
Java_dk_taskero_app_LlamaGgufEngine_nativeRunPrompt(
    JNIEnv * env,
    jobject,
    jstring jModelPath,
    jstring jPrompt,
    jint maxTokens,
    jboolean disableThinking) {
    const char * rawPath = env->GetStringUTFChars(jModelPath, nullptr);
    const char * rawPrompt = env->GetStringUTFChars(jPrompt, nullptr);
    const std::string modelPath(rawPath ? rawPath : "");
    const std::string prompt(rawPrompt ? rawPrompt : "");
    if (rawPath) env->ReleaseStringUTFChars(jModelPath, rawPath);
    if (rawPrompt) env->ReleaseStringUTFChars(jPrompt, rawPrompt);

    std::lock_guard<std::mutex> lock(g_mutex);
    const auto tStart = std::chrono::steady_clock::now();
    const auto elapsedSec = [&tStart]() -> int64_t {
        return std::chrono::duration_cast<std::chrono::seconds>(
                   std::chrono::steady_clock::now() - tStart)
            .count();
    };
    try {
        ensureModelLoaded(modelPath);
        llama_memory_clear(llama_get_memory(g_ctx), false);

        const std::string formatted = formatPromptText(prompt, disableThinking == JNI_TRUE);
        const llama_vocab * vocab = llama_model_get_vocab(g_model);
        int32_t req = -llama_tokenize(
            vocab, formatted.c_str(), static_cast<int32_t>(formatted.size()), nullptr, 0, true, true);
        if (req <= 0) req = static_cast<int32_t>(formatted.size()) + 16;
        std::vector<llama_token> tokens(static_cast<size_t>(req));
        int32_t nTok = llama_tokenize(
            vocab, formatted.c_str(), static_cast<int32_t>(formatted.size()),
            tokens.data(), static_cast<int32_t>(tokens.size()), true, true);
        if (nTok <= 0) {
            throw std::runtime_error("Tokenisering af GGUF-prompt fejlede");
        }

        const int32_t genBudget = std::max<int32_t>(64, std::min<int32_t>(maxTokens, g_n_ctx / 2));
        const int32_t maxPrompt = g_n_ctx - genBudget - 16;
        if (nTok > maxPrompt) nTok = maxPrompt;

        llama_batch_ext * batch = llama_batch_ext_init(g_ctx);
        llama_sampler * smpl = llama_sampler_chain_init(llama_sampler_chain_default_params());
        llama_sampler_chain_add(smpl, llama_sampler_init_top_k(40));
        llama_sampler_chain_add(smpl, llama_sampler_init_top_p(0.95f, 1));
        llama_sampler_chain_add(smpl, llama_sampler_init_temp(0.1f));
        llama_sampler_chain_add(smpl, llama_sampler_init_dist(42));

        std::string output;
        const bool isPrefix = llama_get_attention_type(g_ctx) == LLAMA_ATTENTION_TYPE_PREFIX_LM;
        bool ok = true;
        bool timedOutBeforeJson = false;
        if (isPrefix) {
            if (elapsedSec() > 45) {
                timedOutBeforeJson = true;
            } else {
                ok = evalTokenSlice(g_ctx, batch, tokens.data(), nTok, 0, true, true);
            }
        } else {
            for (int32_t off = 0; off < nTok && ok; off += 512) {
                if (elapsedSec() > 45) {
                    timedOutBeforeJson = true;
                    break;
                }
                int32_t chunk = std::min<int32_t>(512, nTok - off);
                ok = evalTokenSlice(g_ctx, batch, tokens.data() + off, chunk, off, false, off + chunk == nTok);
            }
        }
        if (timedOutBeforeJson) {
            llama_sampler_free(smpl);
            llama_batch_ext_free(batch);
            throw std::runtime_error("GGUF tidsgrænse (45s) overskredet");
        }

        bool inStr = false;
        bool escaped = false;
        bool seenOpenBrace = false;
        int braceDepth = 0;
        llama_pos pos = nTok;
        for (int32_t step = 0; ok && step < genBudget && pos < g_n_ctx - 2; ++step) {
            if (elapsedSec() > 45) {
                if (output.find('{') != std::string::npos) {
                    break;
                }
                timedOutBeforeJson = true;
                break;
            }
            llama_token nextTok = llama_sampler_sample(smpl, g_ctx, -1);
            if (llama_vocab_is_eog(vocab, nextTok)) break;
            char buf[512];
            int32_t pieceLen = llama_token_to_piece(vocab, nextTok, buf, sizeof(buf), 0, false);
            if (pieceLen > 0) {
                output.append(buf, static_cast<size_t>(pieceLen));
                for (int32_t i = 0; i < pieceLen; ++i) {
                    char c = buf[i];
                    if (inStr) {
                        if (escaped) {
                            escaped = false;
                        } else if (c == '\\') {
                            escaped = true;
                        } else if (c == '"') {
                            inStr = false;
                        }
                        continue;
                    }
                    if (c == '"') {
                        inStr = true;
                    } else if (c == '{') {
                        seenOpenBrace = true;
                        braceDepth += 1;
                    } else if (c == '}' && braceDepth > 0) {
                        braceDepth -= 1;
                    }
                }
                if (seenOpenBrace && braceDepth == 0 && output.find("\"items\"") != std::string::npos) {
                    break;
                }
            }
            ok = evalTokenSlice(g_ctx, batch, &nextTok, 1, pos, false, true);
            pos += 1;
        }

        llama_sampler_free(smpl);
        llama_batch_ext_free(batch);
        if (timedOutBeforeJson) {
            throw std::runtime_error("GGUF tidsgrænse (45s) overskredet");
        }
        if (!ok) {
            throw std::runtime_error("GGUF-afkodning fejlede");
        }

        stripTagBlock(output, "<|channel>thought", "<channel|>");
        stripTagBlock(output, "<|thought>", "<thought|>");
        stripTagBlock(output, "<think>", "</think>");
        std::string safe = sanitizeForJniUtf8(output);
        return env->NewStringUTF(safe.c_str());
    } catch (const std::exception & e) {
        throwJavaError(env, e.what());
        return nullptr;
    }
}
