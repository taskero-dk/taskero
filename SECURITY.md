# Sikkerhedspolitik & Trusselsmodel (`Taskero`)

Taskero er bygget efter princippet **"0 bytes Aula-data i skyen ved almindelig brug — kun valgfri anonymiseret fejlrapportering"**. Denne fil dokumenterer præcist, hvilke komponenter der rører følsomme oplysninger på brugerens telefon, og hvilke netværksgrænser appen håndhæver.

---

## 1. Privatlivs- og netværksgarantier (Verificérbart i koden)

| Område | Hvor i koden | Garanti |
|---|---|---|
| **Allowlistet HTTP-bro** | `AulaHttpBridge.kt` (Android) / `AulaHttpBridge.swift` (iOS) | Tillader **kun HTTPS** og **kun** eksplicitte danske skole-/auth-/konto-domæner (`aula.dk`, `unilogin.dk`, `mitid.dk`, `minuddannelse.net`, `meebook.com`, `easyiqcloud.dk`, `docendo.dk`, `systematic-momo.dk`, `docs.google.com`, `taskero.dk` / `www.taskero.dk` / `*.taskero.dk`) samt håndhæver **per-hop redirect-validering** (`instanceFollowRedirects = false` / `BridgeRedirectDelegate`). |
| **Token-isolation** | `AulaHttpBridge.kt` / `.swift` & `taskero-account-api.ts` | `attachAulaToken: false` på alle kald til `taskero.dk`. Aula OAuth-tokens og cookies bliver **aldrig** vedhæftet kald mod Taskeros egne servere. |
| **Lokal MitID & session** | `AulaOAuthPkceClient.kt`/`.swift`, `AulaAuthActivity.kt`, `AulaAuthSheetView.swift`, `AulaSessionStore.kt`/`.swift`, `AndroidKeystoreCipher.kt`, `KeychainHelper.swift` | MitID-godkendelse (OAuth PKCE WebView med MitID app-skift samt Cookie WebView) kører direkte mellem brugerens telefon og `login.aula.dk` / `broker.unilogin.dk` / `nemlog-in.mitid.dk`. På **Android** krypteres Aula-tokens, cookies og lokal tilstand siden Build 36 med **Android Keystore AES-256-GCM** (`AndroidKeystoreCipher`, nøglealias `taskero_master_aes_v1`, med automatisk engangs-migrering af evt. ældre ukrypteret lager og `android:allowBackup="false"`), og siden Build 54 spejles tilstanden ikke i ukrypteret WebView `localStorage`. På **iOS** lagres tokens i systemets krypterede **Keychain** (`KeychainHelper.swift`, `ThisDeviceOnly`), og lokale App Group-filer beskyttes med `completeFileProtectionUntilFirstUserAuthentication` og ekskluderes fra iCloud-backup (`isExcludedFromBackup`). Ved fuldt Aula-logud slettes også cachede bilag (`aula_attachments/`), mens udløbet OAuth (`invalid_grant`) kun fjerner tokens og bevarer lokale børnedata. |
| **Stille Aula-læsning** | `src/aula/aula-inbox-api.ts` | Udfører udelukkende `GET`-kald (`messaging.getThreads`, `messaging.getMessagesForThread`, `posts.getAllPosts`) og kalder aldrig markér-som-læst-endepunkter. |
| **Lokal OCR & PDF** | `NativePdfTextExtractor.kt` (Android `PdfBox-Android`) + `PdfAndImageOcrHelper.kt` (Google ML Kit + `PdfRenderer` fallback) / `OcrAndPdfBridge.swift` (Apple `Vision` + `PDFKit`) | Billeder af *skole sedler* og PDF-bilag behandles lokalt på telefonen og uploades aldrig til sky-OCR eller sky-LLM. Se [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) for licenser og SDK-detaljer. |
| **Lokal AI (valgfri)** | `GemmaModelManager.kt`, `LlamaGgufEngine.kt`, `taskero_llama_jni.cpp` | Hvis brugeren henter en lokal model-fil (`.litertlm` / `.gguf`) fra Hugging Face, kører al inferens offline på telefonens GPU/CPU. |
| **Taskero-konto, Zero-PII binding & frivillig feedback** | `src/auth/taskero-account-api.ts`, `src/auth/aula-bind-client.ts`, `src/auth/beta-feedback-api.ts` | Alle konto- og feedback-kald fra appen sendes **udelukkende til `https://taskero.dk`** (`attachAulaToken: false`). `POST /api/auth/aula-bind` sender kun SHA-256-hashes af domænepræfikserede ID'er (`guardian:` / `profile:` / `user:` / `inst:`, aldrig navne eller Aula-tokens). Frivillig fejl-/pionerrapportering (`submitBetaFeedback` / `submitBenchmarkBundleReport`) sendes kun efter aktivt brugervalg (`BetaReportModal` og `SchoolPioneerCard` låser altid anonymisering og udeladelse af private 1:1-tråde TIL; slettes automatisk efter 60 dage). |

---

## 2. MitID & Aula-uafhængighed

Koden i `AulaOAuthPkceClient`, `AulaAuthActivity`, `AulaAuthSheetView` og `src/aula/*` taler udelukkende med offentligt eksponerede Aula-, Unilogin-, MitID- og ugeplan-endepunkter på vegne af den forælder, der aktivt logger ind med sit eget MitID på sin egen telefon.

> **Ansvarsfraskrivelse:** Taskero er et uafhængigt open source-forældreværktøj og er **ikke** tilknyttet, sponsoreret af, godkendt af eller drevet sammen med KOMBIT A/S, Netcompany, Aula eller MitID / Digitaliseringsstyrelsen. Ændringer hos Aula eller MitID kan til enhver tid kræve opdateringer af appen.

---

## 3. Licenser & rapportering af sikkerhedshuller

Se [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) for oversigt over tredjepartsbiblioteker og -licenser (`skole-parser`, `Preact`, `onnxruntime-android`, `llama.cpp`, Google ML Kit Text Recognition m.fl.).

Under lukket beta distribueres signerede Android-APK'er direkte via [taskero.dk](https://taskero.dk) (sideload), mens iOS distribueres via Apple TestFlight (offentlig Google Play og App Store er endnu ikke åbnet).

Finder du en sårbarhed i Taskero (fx token-lækage, redirect-bypass i `AulaHttpBridge`, XSS i `WebView`/`WKWebView` eller sikkerhedsbrist i lokal lagring), bedes du **ikke** poste et offentligt issue med exploit-koden.

Rapportér privat via:
- **GitHub Security Advisory:** https://github.com/taskero-dk/taskero/security
- **E-mail:** [hej@taskero.dk](mailto:hej@taskero.dk)

Vi kvitterer hurtigst muligt og koordinerer en rettelse før offentliggørelse.
