# Bidrag til Taskero (`CONTRIBUTING.md`)

Tak fordi du vil hjælpe med at gøre hverdagen roligere for danske skole- og børnehaveforældre!

---

## 1. Hurtig guide til pull requests

1. **Kør lokale tjek før du åbner en PR:**
   ```bash
   npm run typecheck
   npm test
   npm run build
   ```
   Hvis du ændrer Android- eller iOS-kode, oplys venligst hvad du har bygget og testet lokalt.
2. **Hold koden modulær:** Vi tilstræber små, læsbare filer (under `400` linjer pr. fil).
3. **Streng regel om anonymitet (Nul persondata / PII):**
   - Brug udelukkende syntetiske testnavne (fx `Emil`, `Freja`), opdigtede skoler og syntetiske tal (`12345678`, `1234AB`).
   - Commit **aldrig** rigtige børne-/forældrenavne, rigtige Aula-tråde, screenshots med genkendelige personer, tokens, keystores (`.p12`/`.jks`) eller passwords.
4. **Varemærker:** Ændringer må ikke bryde [TRADEMARK.md](TRADEMARK.md).

*Handler dit bidrag udelukkende om den danske tekst-, dato- og støjmotor (`skole-parser`)? Send gerne din PR direkte til [github.com/taskero-dk/skole-parser](https://github.com/taskero-dk/skole-parser) (MIT-licens, uden CLA).*

---

## 2. Kort Bidragsaftale (Taskero CLA — hvorfor den findes)

Appen er udgivet under **GNU AGPLv3** ([LICENSE](LICENSE)), så kildekoden altid forbliver fri og åben.  
Apple App Store (og delvist Google Play) tillader imidlertid ikke ren copyleft-distribution af tredjepartskode uden særskilte distributionsrettigheder. For at Taskero lovligt kan medtage dit bidrag i de officielle builds i App Store, Google Play og på `taskero.dk`, beder vi dig bekræfte nedenstående ved din PR:

1. **Du ejer rettighederne:** Du bekræfter, at dit bidrag er dit eget originale arbejde (eller at du har fuld ret til at indsende det), og at du ikke indsender stjålet eller fortrolig kode.
2. **Dobbelt tilladelse til Taskero:** Du licenserer dit bidrag til os og alle andre under **GNU AGPLv3 (`AGPL-3.0-or-later`)**, og du giver samtidig Daniel Marquart (*indehaver bag `taskero.dk`*) en tidsubegrænset, uigenkaldelig, vederlagsfri, ikke-eksklusiv ret til at udgive og distribuere bidraget som del af officielle Taskero-udgivelser i **Apple App Store, Google Play, TestFlight og på `taskero.dk`**.
3. **Du beholder din egen ophavsret:** Du mister ikke rettighederne til din egen kode og kan bruge dit eget bidrag præcis, som du vil, i andre projekter.

Du accepterer denne aftale enkelt ved at afkrydse CLA-feltet i vores pull request-skabelon.
