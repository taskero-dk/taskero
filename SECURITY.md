# Sikkerhedspolitik & Trusselsmodel (`Taskero`)

Taskero er bygget efter princippet **"0 bytes Aula-data i skyen ved almindelig brug - kun valgfri anonymiseret fejlrapportering"**. Denne fil dokumenterer præcist, hvilke komponenter der rører følsomme oplysninger på brugerens telefon, og hvilke netværksgrænser appen håndhæver.

---

## 1. Privatlivs- og netværksgarantier (Verificérbart i koden)

| Område | Hvor i koden | Garanti |
|---|---|---|
| **Allowlistet Aula HTTP-bro** | `AulaHttpBridge.kt` (Android) / `AulaHttpBridge.swift` (iOS) | Tillader **kun HTTPS** og **kun** eksplicitte danske skole-/auth-/konto-domæner (`aula.dk`, `unilogin.dk`, `mitid.dk`, `minuddannelse.net`, `meebook.com`, `easyiqcloud.dk`, `docendo.dk`, `systematic-momo.dk`, `docs.google.com`, `taskero.dk` / `www.taskero.dk` / `*.taskero.dk`) samt håndhæver **per-hop redirect-validering** (`instanceFollowRedirects = false` / `BridgeRedirectDelegate`). |
| **Token-isolation** | `AulaHttpBridge.kt` / `.swift` & `taskero-account-api.ts` | `attachAulaToken: false` på alle kald til `taskero.dk`. Aula OAuth-tokens og cookies bliver **aldrig** vedhæftet kald mod Taskeros egne servere. |
| **Lokal MitID & session** | `AulaOAuthPkceClient.kt`/`.swift`, `AulaAuthActivity.kt`, `AulaAuthSheetView.swift`, `AulaSessionStore.kt`/`.swift`, `AndroidKeystoreCipher.kt`, `KeychainHelper.swift` | MitID-godkendelse (OAuth PKCE WebView med MitID app-skift samt Cookie WebView) kører direkte mellem brugerens telefon og `login.aula.dk` / `broker.unilogin.dk` / `nemlog-in.mitid.dk`. På **Android** krypteres Aula-tokens, cookies og lokal tilstand med **Android Keystore AES-256-GCM** (`AndroidKeystoreCipher`, nøglealias `taskero_master_aes_v1`, `android:allowBackup="false"`), og tilstanden spejles ikke i ukrypteret WebView `localStorage`. På **iOS** lagres tokens i systemets krypterede **Keychain** (`KeychainHelper.swift`, `ThisDeviceOnly`), og lokale App Group-filer beskyttes med `completeFileProtectionUntilFirstUserAuthentication` og ekskluderes fra iCloud-backup (`isExcludedFromBackup`). Ved fuldt Aula-logud slettes også cachede bilag (`aula_attachments/`), mens udløbet OAuth (`invalid_grant`) kun fjerner tokens og bevarer lokale børnedata. |
| **Holdsport / SportMember (lokal REST-bro)** | `HoldsportBridge.kt`, `HoldsportTransport.kt` (Android) / `HoldsportBridge.swift`, `HoldsportTransport.swift` (iOS) | Forbinder direkte fra telefonen til `https://api.holdsport.dk` (REST v1-API, eksakt host-allowlist uden vilkårlige redirects; betalingslinks åbnes kun i systembrowser for `*.holdsport.dk` / `*.sportmember.dk`). Adgangskode og HTTP Basic Auth lagres krypteret i **Android Keystore AES-256-GCM** / iOS **Keychain** (`ThisDeviceOnly`), returneres aldrig til WebView/JS, deles aldrig med `AulaHttpBridge` eller `taskero.dk` og skrubbes før valgfri fejlrapportering (`beta-report-scrub.ts`). |
| **Stille Aula-læsning** | `src/aula/aula-inbox-api.ts` | Udfører udelukkende `GET`-kald (`messaging.getThreads`, `messaging.getMessagesForThread`, `posts.getAllPosts`) og kalder aldrig markér-som-læst-endepunkter. |
| **Lokal OCR & PDF** | `NativePdfTextExtractor.kt` (Android `PdfBox-Android`) + `PdfAndImageOcrHelper.kt` (Google ML Kit + `PdfRenderer` fallback) / `OcrAndPdfBridge.swift` (Apple `Vision` + `PDFKit`) | Billeder af *skole sedler* og PDF-bilag behandles lokalt på telefonen og uploades aldrig til sky-OCR eller sky-LLM. Se [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) for licenser og SDK-detaljer. |
| **Lokal AI (indbygget + valgfri)** | `OnnxGateEngine.kt`, `CoreMlGateEngine.swift`, `AppleIntelligenceBridge.swift`, `GemmaModelManager.kt`, `LlamaGgufEngine.kt`, `taskero_llama_jni.cpp` | Den indbyggede `26,49 MiB` (`27,78 MB` FP16) sætningsklassifikator (`SkoleGateV7`) og brugervalgte lokale model-filer på Android (`.litertlm` / `.gguf`) kører 100 % offline på telefonens CPU/GPU/ANE. På iOS 26+ bruger valgfri Apple Intelligence (`FoundationModels`, `AppleIntelligenceBridge.swift`) udelukkende on-device `SystemLanguageModel.default` uden sky eller Private Cloud Compute - slået **fra** som standard ved Aula-/ugeplansynk (kun forgrundstilvalg, blokeret i baggrunden) og aktiv som lokal hjælp ved brugerbekræftede kamerascannede seddeludkast. |
| **Anonyme fejlrapporter & valgfri konto** | `src/auth/beta-feedback-api.ts`, `src/auth/beta-report-scrub.ts`, `src/auth/bundle-anonymizer.ts`, `src/auth/taskero-account-api.ts` | Appen kræver **ingen Taskero-konto** ved opstart. Alle kald til `https://taskero.dk` kører med `attachAulaToken: false`. Frivillige fejlrapporter (`submitBetaFeedback`) virker helt anonymt uden konto med et tilfældigt lokalt `device_hash`: `BetaReportModal` låser altid anonymisering (`anonymize: true`) og udeladelse af private 1:1-tråde (`excludePrivateThreads: true`) til, slår rå brødtekst fra som standard og viser fuldt JSON-preview før afsendelse. Rapporter slettes automatisk efter 60 dage. |

---

## 2. MitID, Aula & Holdsport-uafhængighed

Koden i `AulaOAuthPkceClient`, `AulaAuthActivity`, `AulaAuthSheetView`, `HoldsportBridge` og `src/aula/*` + `src/holdsport/*` taler udelukkende direkte med offentligt eksponerede Aula-, Unilogin-, MitID-, ugeplan- og Holdsport-endepunkter på vegne af den forælder, der aktivt logger ind på sin egen telefon.

> **Ansvarsfraskrivelse:** Taskero er et uafhængigt, gratis open source-forældreværktøj og er **ikke** tilknyttet, sponsoreret af, godkendt af eller drevet sammen med KOMBIT A/S, Netcompany, Aula, Holdsport eller MitID / Digitaliseringsstyrelsen. Ændringer hos Aula, Holdsport eller MitID kan til enhver tid kræve opdateringer af appen.

---

## 3. Licenser & rapportering af sikkerhedshuller

Se [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) for oversigt over tredjepartsbiblioteker og -licenser (`skole-parser`, `Preact`, `onnxruntime-android`, `llama.cpp`, Google ML Kit Text Recognition m.fl.).

Færdige signerede udgivelser distribueres gratis i dansk Apple App Store (`id6840177449`) til iPhone samt som direkte, kontofri 1-kliks download af signeret Android-beta APK på [taskero.dk/beta/apk](https://taskero.dk/beta/apk) (mens Google Play-godkendelsen kører). Kontofri APK- og signerede web-pakke-opdateringer kører med `attachAulaToken: false` og uden krav om Taskero-konto.

Finder du en sårbarhed i Taskero (fx token-lækage, redirect-bypass i `AulaHttpBridge` eller `HoldsportBridge`, XSS i `WebView`/`WKWebView` eller sikkerhedsbrist i lokal lagring), bedes du **ikke** poste et offentligt issue med exploit-koden.

Rapportér privat via:
- **GitHub Security Advisory:** https://github.com/taskero-dk/taskero/security
- **E-mail:** [hej@taskero.dk](mailto:hej@taskero.dk)

Vi kvitterer hurtigst muligt og koordinerer en rettelse før offentliggørelse.
