# Nabavka — uvoz i istorija ponuda

Izdanje 17.12.2026. Javni katalog ostaje na postojećem GitHub Pages sajtu, bez migracije i plaćenih servisa. Nova ponuda dodaje zaseban zapis; prethodne cene, fotografije i izvorni dokumenti se ne prepisuju.

## Rad u aplikaciji

1. U Nabavci izaberite rasadnik i **datum napisan na ponudi**. Za odgovor na prethodno izvezen zahtev izaberite njegov RFQ broj; skrivena oznaka stavke, naziv, količina, valuta i specifikacija moraju odgovarati originalu.
2. Izaberite XLSX, XLS, ODS ili PDF do 25 MB. Obrada dokumenta i OCR rade na uređaju, bez slanja dokumenta serveru. Prvi PDF/OCR zahteva da se lokalne biblioteke sajta preuzmu preko interneta. Ne obećava se potpuno offline učitavanje.
3. Pregledajte sve redove. Automatski nije označen nijedan red. Neispravne cene, valute, jedinice, formule, konfliktne mere i već uvezeni redovi ne mogu se potvrditi.
4. Označite proverene redove i potvrdite podatke prema originalu. Dugme dodaje nove cene i, kada naziv ne postoji, nove kartice **u ovom pregledaču**. Ponovno učitavanje stranice zadržava te unose.
5. Dodatna rezervna kopija potvrđenih unosa automatski se čuva u IndexedDB, bez dugmadi. Pri otvaranju aplikacije validira se i obnavlja nedostajući primarni lokalni zapis; konflikt se ne prepisuje. Originalne ponude čuvajte odvojeno. Brisanje svih podataka sajta, gubitak uređaja ili profila pregledača može obrisati obe lokalne kopije. Ovo nije udaljena rezervna kopija.

Samostalni dokument mora imati nedvosmislene kolone: `Botanical name` / `Plant` / `Latinski naziv`, `Specifications` / `Specifikacija`, `Unit` / `Jedinica`, `Unit price (EUR)` / `Cena (EUR)`. Za cenu bez valute u zaglavlju potrebna je kolona `Currency` / `Valuta` sa EUR. Podržane jedinice označavaju komad. Specifikacija mora imati imenovane parametre, npr. `Height: 300 cm; Girth: 18-20 cm; Pot: 90 L`. Vrednosti `1.234` i `1,234` se odbijaju jer su dvosmislene; `1.234,56` je prihvaćeno kao 1234,56. Cena 1 EUR je validna kod nove potvrđene ponude.

PDF rasporedi i OCR nisu univerzalni: nejasne kolone, pomešane valute, neoznačene mere ili sken koji nije čitljiv zahtevaju pregled i ispravnu tabelarnu ponudu. PDF ima limit 100 strana i ograničenje veličine slike za OCR. RFQ identitet se proverava iz originalnog Excel odgovora; PDF se obrađuje kao samostalna ponuda. Cena i parametri iz OCR-a zahtevaju istu ručnu potvrdu kao Excel.

Paket čuva naziv dokumenta, SHA-256, list ili stranu, broj reda, datum i vreme potvrde. Ponovni uvoz identičnog izvornog reda istog rasadnika ne pravi duplikat. Drugi dokument predstavlja novu istorijsku ponudu i ostaje odvojen. Datum provere nije datum cene; dostupnost se ne pretpostavlja.

## Dodavanje u zajednički javni katalog

Pregledač nema GitHub token i ne objavljuje automatski. Automatska objava i udaljena kopija zahtevaju autorizovani privatni servis koji još nije aktiviran. Administrator može izdvojiti potvrđeni JSON iz lokalnog skladišta za postojeći pregledani postupak. Potvrđeni paket se primenjuje u lokalnoj kopiji repozitorijuma:

```sh
node scripts/apply-nabavka-import.mjs /putanja/demetra-nabavka-uvozi.json
node scripts/apply-nabavka-import.mjs /putanja/demetra-nabavka-uvozi.json --write
node scripts/check-catalog.mjs
node --test scripts/tests/test_nabavka_import.mjs
```

Prva komanda daje pregled bez upisa. Druga dodaje nove zapise u postojeće datoteke i proširuje odobreni obuhvat novih biljaka dokazom ponude. Čuva i neaktivne arhivske zapise. Konflikt istog ID-a se odbija; ponavljanje istog paketa ne menja datoteke. Tek pregledani git diff i commit na `main` objavljuju podatke svim korisnicima. Naziv datoteke i drugi metapodaci u paketu postaju javni zajedno sa cenama; originalni Excel/PDF se ne objavljuje ovom skriptom. Istovremeno pokretanje sprečava lokalni lock. Posle prekida procesa proverite git diff i lock pre ponavljanja.

Automatsko internet osvežavanje cena ostaje isključeno. Ručni dokumentovani uvoz je izričit dodatak ranijoj politici arhive, a ne zamena izvora za stare zapise.

## Provere i preostali uslovi

Pre automatizacije izvršeni su stvarni binarni Excel izvoz/uvoz iz postojećeg memoranduma, tekstualni PDF i skenirani PDF/OCR u Chromiumu, čuvanje nakon reload-a, duplikati, vraćanje rezervne kopije, odbijanje formula i neuspeh lokalnog čuvanja. Test pregledača je dopunjen proverom automatske IndexedDB kopije i oporavka nakon gubitka primarnog zapisa; rezultat nove provere treba potvrditi izvršavanjem. To su **kontrolisani testni dokumenti**, a ne novoprimljene komercijalne ponude. U ovom radu nisu bile dostupne originalne datoteke ranije ZIP arhive; završna provera njihovih konkretnih rasporeda ostaje uslov pre masovnog uvoza.

Ponovljive provere:

```sh
node --test scripts/tests/test_nabavka_import.mjs
node --test server/graph/service.test.mjs
python scripts/tests/build_nabavka_fixtures.py
PDF_PLAYWRIGHT_PATH=/putanja/node_modules/playwright node scripts/tests/test_nabavka_browser.mjs
```

PDF/OCR runtime priprema postojeći `deploy.yml`; pre lokalnog browser testa iste biblioteke moraju biti u `assets/vendor/pdf-runtime/`. Browser test čuva lokalni izveštaj i snimke u `work/nabavka-qa/`, bez menjanja javnih podataka. Standardne provere Nabavke i Graph servisa izvršavaju se pri svakoj objavi; puna OCR provera uključena je pri ručnom pokretanju deploy workflow-a.

[Kontakti 28 rasadnika](NABAVKA-CONTACTS.md): 23 adrese potvrđene u službenim javnim izvorima, pet bez potvrđenog kontakta. Isporuka email-a nije testirana. [Graph priprema](NABAVKA-GRAPH.md) opisuje IT autorizaciju i hosting, koji nisu aktivirani. Slanje u aplikaciji ostaje onemogućeno.
