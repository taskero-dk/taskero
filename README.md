# Taskero (*"Skoletaske + Ro"*)

**100 % gratis, reklamefri og open source (AGPLv3) dansk forældreapp til Aula, ugeplaner, Holdsport og skolesedler - Android & iOS.**

Taskero forbinder direkte fra din egen telefon til Aula via MitID og til Holdsport / SportMember via REST-API, læser ugeplaner, beskeder, opslag og fotograferede *skole sedler* **lokalt på telefonen**, og samler det hele i én aftenliste (*"Forbered i morgen"*) og din kalender - med **0 bytes Aula-data i skyen ved almindelig brug** og **ingen krav om Taskero-konto**.

> **Fælles open source-motor (`skole-parser`, MIT):** Taskero er mit åbne bud på en mobilapp, der udstiller lokalt behandlede skoledata i hverdagen. Selve den danske oversættelsesmotor ligger i søster-repoet [`taskero-dk/skole-parser`](https://github.com/taskero-dk/skole-parser) under **MIT-licens**, så alle frit kan bygge videre med egne apps, kalendersynk, lokale dashboards eller andre værktøjer - uden at sende børns Aula-data til sky-AI.
> **Hvorfor open source og 0 kr.?** Du skal ikke bare *tro* på, at dine børns skoledata og MitID-session bliver på telefonen - du kan selv læse og verificere koden. Appen er 100 % gratis uden reklamer, uden køb i appen og uden abonnement.

---

## Funktioner & arkitektur

- **Preact + TypeScript mobil-UI (`src/`):** Delt på tværs af Android og iOS.
- **4 lokale Aula-kanaler med skrivebeskyttet indbakkelæsning (`src/aula/`):**
  1. **Tilstedeværelse, SFO-zoner & *gå-selv*:** Normaliserer tjek-ind/ud, henteaftaler og 2-ugers *SFO-ugen*-tidslinje (`sfo-timeline.ts`).
  2. **Skema & 5 ugeplan-udbydere:** EasyIQ (`0001`/`0128`/`0142`), Min Uddannelse (`0029`/`0023`/`0030`), Meebook (`0004`), Docendo (`0057`) og Systematic Momo / Huskelisten (`0062`), plus bookede/mangler *skole-hjem samtaler*, ferie-registrering og 4-ugers klassefødselsdage.
  3. **Stille indbakke & gruppefiltrerede opslag:** Udfører udelukkende `GET`-kald (`aula-inbox-api.ts`) og kalder aldrig markér-som-læst-endepunkter.
  4. **Bilag, kamera & *skole sedler*:** Lokal PDF-tekstudtræk på Android via `PdfBox-Android` (`NativePdfTextExtractor.kt`) med offline OCR-fallback via Google ML Kit + `PdfRenderer` (`PdfAndImageOcrHelper.kt`) samt Apple Vision + PDFKit (`OcrAndPdfBridge.swift`), delingsark (`ACTION_SEND` / `TaskeroShareExtension`) og 1-tryks SMS-SU / MobilePay-kopiering.
- **Holdsport / SportMember & egne husketing (`+Husk`):** Forbinder direkte fra telefonen til Holdsport / SportMember via det officielle REST v1-API (`https://api.holdsport.dk/v1`, krypterede loginoplysninger i Android Keystore / iOS Keychain via `HoldsportBridge.kt` / `HoldsportBridge.swift`) med børnekobling, aktivitetskort, 1-tryks RSVP og uafhængig synkronisering, samt lokale engangs- og ugentlige `+Husk`-regler pr. barn.
- **Lokal 3-lags oversættelsesmotor (standard til på Android & iOS):**
  1. **Lag 1 (`skole-parser`, MIT):** Den deterministiske danske parser fra [`taskero-dk/skole-parser`](https://github.com/taskero-dk/skole-parser) (0 netværkskald, kører på alle enheder).
  2. **Lag 2 (`SkoleGateV7`, standard til på både Android og iOS inkl. iOS 26+):** Indbygget lokal sætningsklassifikator (`26,49 MiB` / `27,78 MB` FP16; `OnnxGateEngine.kt` via Microsoft ONNX Runtime på Android CPU og `CoreMlGateEngine.swift` via Apple Core ML på iOS 17+) på prosa, opslag og PDF-bilag. Når binære `.onnx`/`.mlmodelc`-vægte ikke er pakket med, falder appen automatisk og stille tilbage til ren `Dansk Hybrid-motor`.
  3. **Lag 3 (valgfri lokal LLM, slået fra som standard ved Aula- og ugeplansynk):** På Android valgfrit tilvalg af lokal Gemma 4 (`LiteRT-LM`) eller dansk `GGUF`-model via `llama.cpp` JNI (`android/app/src/main/cpp`); på iOS 26+ valgfrit tilvalg af on-device Apple Intelligence (`FoundationModels`, `AppleIntelligenceBridge.swift`) kun ved forgrundssynk (aldrig i baggrunden; Apple Intelligence hjælper derudover automatisk ved manuel kamerascanning af sedler før brugerbekræftelse, 100 % lokalt på enheden uden sky).
- **Direkte kalender & widgets (`CalendarSyncBridge`, `TaskeroWidgetProvider`, `TaskeroWidget`):** Skriver valgfrit direkte til den kalenderkonto du selv vælger (lokal, iCloud eller Google Kalender) uden `.ics`-filer samt hjemmeskærmswidget med `Pakket ✓`.
- **Sikker lokal MitID-forbindelse:** OAuth PKCE med MitID app-skift (`AulaOAuthPkceClient` / `MitIdAppSwitchHelper`) og Cookie WebView direkte mod `aula.dk` / `unilogin.dk` / `mitid.dk` med per-hop redirect-tjek (`AulaHttpBridge`). Android krypterer session og lokal tilstand med Android Keystore AES-256-GCM (`AndroidKeystoreCipher`) uden WebView `localStorage`-klartekstkopi; iOS bruger Keychain + hardwarebeskyttet, iCloud-ekskluderet App Group (`TaskeroAppGroup`).

---

## Ingen konto-gate & selv-byg

Appen kræver **ingen Taskero-konto** ved opstart, og **Android beta-opdateringer (APK + signerede web-pakker) virker automatisk uden konto**. Brugeren går direkte til lokalt Aula-login, Overblik eller den indbyggede **Demo-familie** (*Emil & Freja*), som kører uden konto og uden netværk. En valgfri gratis e-mailkonto findes kun sammenfoldet under *Indstillinger* til eksisterende betatestere (dataeksport/sletning) eller frivillige e-mailopdateringer.

- **Byg web-bundlen & kør tests (Node.js `>= 22`):**
  ```bash
  npm install
  npm run typecheck
  npm test
  npm run build
  ```
- **Byg Android-app lokalt (`android/`):**
  Kør `npm run build` først (genererer `android/app/src/main/assets/www`). Derefter kan `gradle testDebugUnitTest` og `gradle assembleDebug` køres med Gradle 8.10+ (eller i Android Studio) uden release-keystore (debug bruger standard Android-debugnøgle; binær `gradle-wrapper.jar` udelades bevidst af git, så repoet kun indeholder kildekode), mens `gradle assembleBetaRelease` eller `gradle bundlePlayRelease` (Google Play uden beta-OTA) kræver din egen PKCS12-keystore i `android/keystore/taskero-mvp.p12` + miljøvariablen `TASKERO_KEYSTORE_PASS` (fejler eksplicit, hvis den mangler). Bemærk at `OnDeviceAiBenchTest.kt` (`androidTest`) kræver en lokalt klargjort `.onnx`-fil i assets.
  *Bemærk:* Valgfri lokal `.gguf`-inferens bruger C++ JNI-broen i `android/app/src/main/cpp/` (`CMakeLists.txt` + `taskero_llama_jni.cpp`), hvor `LLAMA_SRC_DIR` skal pege på en kompatibel `llama.cpp`-checkout (fx den anvendte PrefixLM-kompatible fork); `.litertlm`-modeller og offline ML Kit OCR virker uden eget C++-byg.
- **Byg iOS-app lokalt (`ios/`, kræver macOS + Xcode 27+ + XcodeGen):**
  Kør `npm run build` (spejler også til `ios/Taskero/Resources/www`), kør `xcodegen generate` i `ios/`, og byg `Taskero.xcodeproj` i Xcode eller via `xcodebuild`. (Xcode 27+ med iOS 26+ SDK kræves pga. `FoundationModels`.)
- **Valgfri ONNX / Core ML-modelvægt (`assets/models/` / `Resources/models/`):**
  Binære modelvægte (`*.onnx`, `*.mlpackage`, `*.mlmodelc`, `*.pt`) udelades bevidst af git-kildekodehistorikken; `model_meta.json` og `vocab.txt` følger med, så tokenizer-tests (`WordPieceTokenizerTest.kt`) og `xcodegen generate` virker direkte. Den kompakte `26,49 MiB` (`27,78 MB` FP16) tekstklassifikator (`SkoleGateV7`, baseret på `Maltehb/aelaectra-danish-electra-small-cased`, MIT) er trænet udelukkende på offentligt tilgængelige danske skoledokumenter og syntetiske eksempler med automatisk anti-ekko-kontrol (aldrig på brugeres live Aula-data) og kan hentes frit under MIT-licens fra [`taskero-dk/skole-parser` (`skole-gate-v7`)](https://github.com/taskero-dk/skole-parser/releases/tag/skole-gate-v7). Appen kompilerer og kører fuldt ud uden vægtfilen og falder automatisk tilbage til ren `Dansk Hybrid-motor`.

---

## Releases & verificering (SHA-256)

GitHub Releases i dette repository indeholder **kildekode-tags og SHA-256-kontrolsummer** for officielle Taskero-udgivelser.

Færdige, signerede udgivelser distribueres gratis via:
- **Apple App Store (iPhone):** [apps.apple.com/dk/app/taskero/id6840177449](https://apps.apple.com/dk/app/taskero/id6840177449)
- **[taskero.dk/beta/apk](https://taskero.dk/beta/apk) (Android, ingen konto):** Direkte 1-kliks download af signeret Android-beta APK med SHA-256-kontrolsum, mens Google Play-godkendelsen kører.

### Sideload & Google Play Protect (Android beta)

Når du installerer eller opdaterer Android-betaen direkte via Chrome fra **[taskero.dk/beta/apk](https://taskero.dk/beta/apk)**, kan Google Play Protect vise en standardadvarsel, fordi appen er signeret med en ny uafhængig udgivelsesnøgle:
- Viser Play Protect scanning: tryk **Scan app** -> **Installer**.
- Viser Play Protect *"Harmful app blocked"* / *"Skadelig app blokeret"*: tryk på *Flere oplysninger* (*More details*) og vælg **`Install anyway`** / **`Installer alligevel`** (**tryk ikke på `OK`**, da det afbryder installationen).
- Alle lokale Aula-, Holdsport-, MitID- og AI-data bevares ved opgradering ovenpå en eksisterende installation, og appen beder **ikke** om `REQUEST_INSTALL_PACKAGES`.
- **Kontrollér APK-ægthed via SHA-256:** Sammenlign `sha256sum taskero-v*.apk` (eller certifikatets SHA-256 via `apksigner verify --print-certs`) med den officielle kontrolsum på denne releaseside i GitHub Releases.

---

## Licens, varemærke & uafhængighed

- **App-kode:** Udgivet under **GNU Affero General Public License v3.0 eller nyere (`AGPL-3.0-or-later`)** - se [LICENSE](LICENSE). Det betyder, at enhver videreudgivelse eller netværksbaseret tjeneste baseret på denne app skal forblive open source under AGPLv3.
- **Oversættelsesmotor:** [`taskero-dk/skole-parser`](https://github.com/taskero-dk/skole-parser) er udgivet separat under **MIT-licens**.
- **Tredjepartslicenser & SDK'er:** Se [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) for fuld oversigt over `Maltehb/aelaectra-danish-electra-small-cased` (MIT), `onnxruntime-android` (MIT), `llama.cpp` (MIT), `PdfBox-Android` (Apache-2.0), `Preact` (MIT) og Google ML Kit Text Recognition (`ML Kit Terms of Service` på Android; iOS har `0` tredjeparts Swift packages).
- **Varemærke:** Navnet **Taskero**, app-ikoner, `taskero.dk` og app-ID'er (`dk.taskero.app*`) er varemærkebeskyttede - se [TRADEMARK.md](TRADEMARK.md).
- **Bidrag & sikkerhed:** Se [CONTRIBUTING.md](CONTRIBUTING.md) (indeholder en kort 1-siders bidragsaftale) og [SECURITY.md](SECURITY.md).

> **Uafhængighedserklæring:** Taskero er et uafhængigt, gratis open source-forældreværktøj og er **ikke** tilknyttet, sponsoreret af eller godkendt af KOMBIT A/S, Netcompany, Aula, Holdsport eller MitID / Digitaliseringsstyrelsen.
