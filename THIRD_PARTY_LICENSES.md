# Tredjepartslicenser & SDK-oversigt (`Taskero`)

Taskeros mobilapp-kildekode (`apps/taskero-mobile` / `github.com/taskero-dk/taskero`) er udgivet under **GNU Affero General Public License v3.0 eller nyere (`AGPL-3.0-or-later`)** - se [LICENSE](LICENSE) og [TRADEMARK.md](TRADEMARK.md).

Denne fil dokumenterer open source-komponenter, model-/ordlistegrundlag og proprietære/platformsspecifikke SDK'er, der indgår i mobilappen på Android og iOS.

---

## 1. Oversigt over tredjepartskomponenter

| Komponent | Platform / Anvendelse | Licens | Kilde / Bemærkning |
|---|---|---|---|
| **Preact** (`preact`) | Mobil UI (Android & iOS `WebView`) | **MIT** | `https://preactjs.com` (Copyright (c) 2015-present Jason Miller) |
| **skole-parser** (`skole-parser`) | Deterministisk dansk parser | **MIT** | `https://github.com/taskero-dk/skole-parser` |
| **Maltehb/aelaectra-danish-electra-small-cased** | Basemodel & dansk WordPiece-ordliste (`vocab.txt`) for lokal sætningsgate | **MIT** | `https://huggingface.co/Maltehb/aelaectra-danish-electra-small-cased` |
| **Microsoft ONNX Runtime** (`com.microsoft.onnxruntime:onnxruntime-android:1.32.0`) | Android lokal ONNX-inferens (`OnnxGateEngine.kt`) | **MIT** | `https://github.com/microsoft/onnxruntime` (Copyright (c) Microsoft Corporation) |
| **llama.cpp** | Valgfri lokal GGUF-inferens via C++ JNI (`android/app/src/main/cpp/`) | **MIT** | `https://github.com/ggml-org/llama.cpp` (Copyright (c) 2023-2026 Georgi Gerganov & contributors) |
| **Google ML Kit Text Recognition** (`com.google.mlkit:text-recognition:16.0.1`) | Android offline billed-/seddel-OCR (`PdfAndImageOcrHelper.kt`) | **ML Kit Terms of Service** (proprietær Google SDK) | `https://developers.google.com/ml-kit/terms` · Trækker transitive Play Services / `transport-backend-cct`-klasser i Android-binærfilen |
| **Google AI Edge LiteRT-LM** (`com.google.ai.edge.litertlm:litertlm-android:0.19.1`) | Valgfri lokal `.litertlm`-modelafvikling på Android | **Apache-2.0** | `https://github.com/google-ai-edge/LiteRT-LM` |
| **PdfBox-Android** (`com.tom-roush:pdfbox-android:2.0.27.0`) | Android indbygget PDF-tekstudtræk (`NativePdfTextExtractor.kt`) | **Apache-2.0** | `https://github.com/TomRoush/PdfBox-Android` · Trækker transitive Bouncy Castle-hjælpebiblioteker (`bcprov`/`bcpkix`/`bcutil`, Bouncy Castle License / MIT-kompatibel) |
| **AndroidX (`core-ktx`, `appcompat`, `activity-ktx`, `webkit`, `work-runtime-ktx`)** | Android-app-fundament & `WebViewAssetLoader` | **Apache-2.0** | Jetpack / Android Open Source Project |
| **@fontsource/dm-sans** (`@fontsource/dm-sans:5.3.0`) | Indlejrede `.woff`/`.woff2`-skrifttyper til brødtekst i mobil UI (Android & iOS `WebView`) | **OFL-1.1** | `https://fontsource.org/fonts/dm-sans` (Copyright 2014 The DM Sans Project Authors) |
| **@fontsource/lora** (`@fontsource/lora:5.3.0`) | Indlejrede `.woff`/`.woff2`-skrifttyper til rubrikker i mobil UI (Android & iOS `WebView`) | **OFL-1.1** | `https://fontsource.org/fonts/lora` (Copyright 2011 The Lora Project Authors, Reserved Font Name "Lora") |
| **iOS-platformrammer (`WebKit`, `Vision`, `PDFKit`, `EventKit`, `CoreML`, `CryptoKit`, `WidgetKit`, `FoundationModels`)** | iOS-app, OCR (`Vision` + `PDFKit`) og evt. Apple Intelligence (iOS 26+) | **Apple SDK / systembiblioteker** | **0 tredjeparts Swift packages** (`BigInt` er fjernet) |

> **Bemærk om valgfrie lokale AI-modeller og binære vægte:**
> Prætrænede binære `.onnx` / `.mlmodelc`-vægte til sætningsgaten (`SkoleGateV7`) er udgivet separat under **MIT-licens** på [`https://github.com/taskero-dk/skole-parser/releases/tag/skole-gate-v7`](https://github.com/taskero-dk/skole-parser/releases/tag/skole-gate-v7), mens brugervalgte Gemma 4 / GGUF-modeller (hentet valgfrit fra Hugging Face) ligger uden for OSS-kildekodetræet og er underlagt deres respektive modelvilkår (f.eks. Gemma Terms of Use eller modelkortets MIT/Apache-licens).

---

## 2. MIT-licenstekst (for MIT-komponenter)

Følgende licenstekst gælder for `Preact`, `skole-parser`, `Maltehb/aelaectra-danish-electra-small-cased`, `onnxruntime-android` og `llama.cpp` i henhold til deres respektive copyright-meddelelser:

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## 3. Google ML Kit Text Recognition (Android)

Android-udgaven anvender `com.google.mlkit:text-recognition:16.0.1` udelukkende til lokal tekstgenkendelse (OCR) på fotografier af skolesedler samt på billedbaserede/scannede PDF-sider uden indlejret tekstlag (mens `com.tom-roush:pdfbox-android:2.0.27.0` under **Apache-2.0** udtrækker indlejret tekst direkte fra digitale PDF'er). Biblioteket er underlagt Googles **ML Kit Terms of Service** (`https://developers.google.com/ml-kit/terms`) og er ikke open source-kildekode. iOS-udgaven anvender i stedet Apples indbyggede `Vision`- og `PDFKit`-rammer uden tredjeparts OCR-SDK'er.

---

## 4. Indlejrede skrifttyper (`OFL-1.1`)

Mobilappen indlejrer `.woff`/`.woff2`-filer fra `@fontsource/dm-sans` og `@fontsource/lora` i den byggede web-bundle under **SIL Open Font License, Version 1.1 (`OFL-1.1`)** (`http://scripts.sil.org/OFL`):

- **DM Sans** (`@fontsource/dm-sans`): Copyright 2014 The DM Sans Project Authors (`https://github.com/googlefonts/dm-fonts`), licensed under OFL-1.1.
- **Lora** (`@fontsource/lora`): Copyright 2011 The Lora Project Authors (`https://github.com/cyrealtype/Lora-Cyrillic`), with Reserved Font Name `"Lora"`, licensed under OFL-1.1.

```text
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
Permission is hereby granted, free of charge, to any person obtaining a copy
of the Font Software, to use, study, copy, merge, embed, modify, redistribute,
and sell modified and unmodified copies of the Font Software, subject to the
following conditions:
1) Neither the Font Software nor any of its individual components, in Original
or Modified Versions, may be sold by itself.
2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy contains
the above copyright notice and this license.
3) No Modified Version of the Font Software may use the Reserved Font Name(s)
unless explicit written permission is granted by the corresponding Copyright Holder.
4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font Software
shall not be used to promote, endorse or advertise any Modified Version, except
to acknowledge the contribution(s) or with explicit written permission.
5) The Font Software, modified or unmodified, in part or in whole, must be
distributed entirely under this license, and must not be distributed under any
other license.
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
```

Se også [README.md](README.md) og [SECURITY.md](SECURITY.md).
