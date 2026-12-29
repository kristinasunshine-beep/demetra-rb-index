# Nabavka — uvoz i istorija ponuda

**29.12.2026.** Na vrhu Nabavke dugme **Uvezi ponudu rasadnika** vodi do uvoza. Na javnom sajtu možete pripremiti poruku sa Excel prilogom bez povezivanja sandučeta.

Izdanje 17.12.2026. Javni katalog ostaje na postojećem GitHub Pages sajtu, bez migracije i plaćenih servisa. Nova ponuda dodaje zaseban zapis; prethodne cene, fotografije i izvorni dokumenti se ne prepisuju.

## Rad u aplikaciji

1. Izaberite rasadnik i unesite datum napisan na ponudi u obliku **16.12.2026.**, **16122026** ili preko kalendara. Za odgovor na izvezen zahtev izaberite njegov RFQ broj. Skrivena oznaka stavke, naziv, količina, valuta i specifikacija moraju odgovarati originalu.
2. Prevucite dokument ili pritisnite **Izaberi dokument**. Podržani su XLSX, XLS, ODS i PDF do 25 MB. Možete početi i izborom dokumenta. Posle promene datuma, rasadnika ili vrste dokumenta pregled se obnavlja i treba ponovo proveriti stavke. PDF uvezite kao **Ponuda ili cenovnik**. Obrada i prepoznavanje teksta sa skenova rade na uređaju. Za prvo učitavanje potrebna je internet veza.
3. Pregledajte sve redove. Automatski nije označen nijedan red. Neispravne cene, valute, jedinice, formule, konfliktne mere i već uvezeni redovi ne mogu se potvrditi. Pregled prikazuje do 60 redova po stranici i pamti izbor pri prelasku između stranica.
4. Označite proverene redove i potvrdite podatke prema originalu. Dugme dodaje nove cene i, kada naziv ne postoji, nove kartice **u ovom pregledaču**. Ponovno učitavanje stranice zadržava te unose.
5. Dodatna rezervna kopija potvrđenih unosa automatski se čuva u IndexedDB, bez dugmadi. Pri otvaranju aplikacije validira se i obnavlja nedostajući primarni lokalni zapis; konflikt se ne prepisuje. Originalne ponude čuvajte odvojeno. Brisanje svih podataka sajta, gubitak uređaja ili profila pregledača može obrisati obe lokalne kopije. Ovo nije udaljena rezervna kopija.

Samostalni dokument mora imati nedvosmislene kolone: `Botanical name` / `Plant` / `Latinski naziv`, `Specifications` / `Specifikacija`, `Unit` / `Jedinica`, `Unit price (EUR)` / `Cena (EUR)`. Za cenu bez valute u zaglavlju potrebna je kolona `Currency` / `Valuta` sa EUR. Podržane jedinice označavaju komad. Specifikacija mora imati imenovane parametre, npr. `Height: 300 cm; Girth: 18-20 cm; Pot: 90 L`. Vrednosti `1.234` i `1,234` se odbijaju jer su dvosmislene; `1.234,56` je prihvaćeno kao 1234,56. Cena 1 EUR je validna kod nove potvrđene ponude.

PDF rasporedi i OCR nisu univerzalni: nejasne kolone, pomešane valute, neoznačene mere ili sken koji nije čitljiv zahtevaju pregled i ispravnu tabelarnu ponudu. PDF ima limit 100 strana i ograničenje veličine slike za OCR. RFQ identitet se proverava iz originalnog Excel odgovora; PDF se obrađuje kao samostalna ponuda. Cena i parametri iz OCR-a zahtevaju istu ručnu potvrdu kao Excel.

Paket čuva naziv dokumenta, SHA-256, list ili stranu, broj reda, datum i vreme potvrde. Ponovni uvoz identičnog izvornog reda istog rasadnika ne pravi duplikat. Drugi dokument ne mora biti nova komercijalna ponuda; pre upisa uporediti dobavljača, broj ponude, projekat i pozicije. Datum provere nije datum cene; dostupnost se ne pretpostavlja.

## Protokol za revizije i alternative

U Nabavci izaberi **Lorberg**, upiši datum sa ponude i učitaj samostalni tekstualni PDF za **Bristol Park**. Za prepoznatu ponudu sa prethodnom verzijom u katalogu, INDEX prikazuje razlike i link do kartice kada isti botanički naziv može da poveže jednoznačno. Link do kartice nije potvrda da varijanta ispunjava zahtev. Ovaj prikaz nema dugme za upis cena. Drugačiji format, sken i ostali rasadnici ostaju na opštem putu pregleda. Planer je dostupan i odvojeno iz dva normalizovana JSON dokumenta. Pošta nije povezana ovim korakom. Ne unositi poslovne originale, zaglavlja mejla ili izlaz planera u javni repozitorijum.

| Ishod | Postupak |
| --- | --- |
| Ponovljen fajl ili nov PDF sa istim pozicijama, specifikacijama i uslovima | Bez nove aktivne cene i bez ručnog pregleda. |
| Ista potvrđena pozicija i specifikacija, novija cena/količina/uslovi | Pripremiti novu važeću verziju i sačuvati staru kao istoriju; ne ostaviti dve aktivne za isti identitet. |
| Nova tačna stavka sa potpunim dokazom | Pronaći postojeću karticu po potvrđenom identitetu ili predložiti novu, bez dupliranja kartice. |
| Jasno označena i povezana alternativa | Evidentirati odvojeno kao **Alternativa**, uz razliku u odnosu na zahtev. Ne zamenjuje osnovnu stavku, ne ulazi u tačna poklapanja ni u izvoz bez izričitog izbora. Ručno se odlučuje o korišćenju, ne o svakom prijemu. |
| Nejasna veza, različita specifikacija na istoj poziciji, konflikt iste datumske verzije, valuta, jedinica ili nedovršeni dokazi | Zaustaviti samo taj red za stručnu proveru. Ne pogađati vrednost. |
| Dobavljač izričito označi nedostupno | Evidentirati izjavu sa datumom i izvorom; ne postavljati cenu na nulu. |
| Ranija pozicija izostavljena iz novog dokumenta | Zabeležiti izostanak, ne izvoditi zaključak o lageru i ne brisati istoriju. |

Kada se poveže, tok je: potvrđeni poslovni sandučić → identifikacija rasadnika, projekta i broja ponude → parsiranje i validacija → poređenje revizija → red za izuzetke → potvrđena promena kartice i provera da Brza preporuka ne koristi alternativu kao tačno poklapanje. Javna objava mora da koristi samo podatke predviđene za javni katalog. Za ovu fazu ne uvoditi privatni hosting, rezervno udaljeno skladište niti plaćeni servis; autorizaciju i mogućnost bezbedne objave iz GitHub Actions proveriti odvojeno.

```sh
node scripts/plan-nabavka-revision.mjs previous.json incoming.json
```

Ulaz: dva JSON dokumenta sa istim `nurseryId`, `quoteNumber`, `projectKey`, datumom `YYYY-MM-DD` i nizom `rows`. Red sadrži izvornu `position`, `name`, `spec`, numeričke `price` i `quantity`, `currency`, `unit: "piece"`, `kind: "exact" | "alternative"` i po potrebi `alternativeFor`, `terms` ili dokazano `availability: "unavailable"`. Vezu alternative preuzeti iz izvora ili potvrđenog mapiranja, ne iz pretpostavke. Planer ne menja JSON ulaz, katalog ni GitHub.

## Dodavanje u zajednički javni katalog

Pregledač nema GitHub token i ne objavljuje automatski. Automatska objava i udaljena kopija zahtevaju autorizovani privatni servis koji još nije aktiviran. Administrator može izdvojiti potvrđeni JSON iz lokalnog skladišta za postojeći pregledani postupak. Potvrđeni paket se primenjuje u lokalnoj kopiji repozitorijuma:

```sh
node scripts/apply-nabavka-import.mjs /putanja/demetra-nabavka-uvozi.json
node scripts/apply-nabavka-import.mjs /putanja/demetra-nabavka-uvozi.json --write
node scripts/check-catalog.mjs
node --test scripts/tests/test_nabavka_import.mjs scripts/tests/test_nabavka_draft.mjs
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

## Poruka za Outlook

Posle **Pripremi Excel zahtev**, u evidenciji izaberite **Preuzmi za Outlook sa Excelom** pored primaoca. Za svaki rasadnik nastaje zaseban lokalni `.eml`. Posle ponovnog otvaranja stranice aplikacija pravi prilog iz sačuvanih stavki tog zahteva. Proverite pošiljaoca, primaoca i Excel pre slanja. Ako program prikaže poruku samo za čitanje, koristite **Otvori mejl bez priloga** i priložite Excel ručno. Automatski prijem i slanje preko Microsofta zahtevaju [posebno odobrenje](NABAVKA-GRAPH.md). Aplikacija na javnom sajtu ne traži lozinku za poštu.

[Provera kontakata 28 rasadnika](NABAVKA-CONTACTS.md) dokumentuje 24 adrese iz javnih izvora. Za Topalović, Tine, Jugoslav i Omoriku nedostaje potvrda identiteta izdavača. Isporuka poruka nije testirana.

## Centralna Nabavka bez dodatnog hostinga (22.12.2026.)

Statički javni INDEX je i dalje na GitHub Pages. U opcionalnom režimu na istom računaru Graph servis prikazuje **isti INDEX**, na `http://127.0.0.1:8787/`, i centralni panel omogućava stvaranje zahteva, zasebnu potvrdu slanja (po primaocu), prijem i pregled priloga, potvrdu redova, sinhronizaciju potvrđenog kataloga u pregledač i preuzimanje Excel/PDF originala. Token je samo u memoriji operaterove kartice; nije u javnom kodu, localStorage ili GitHub-u.

- Uvoz Excel odgovora na registrovani RFQ proverava identitet, naziv, specifikaciju, količinu i valutu. Samostalni dokument preuzima se samo od dozvoljenog i jednoznačno identifikovanog pošiljaoca. Neusklađeni RFQ identifikatori se ne prebacuju tiho u običan uvoz.
- Ako je besplatni `pdftotext` (Poppler) instaliran na računaru, servis može bez spoljne usluge pročitati tekstualni PDF, ponuditi validne tabele i prepoznati Lorberg Bristol reviziju. Skenovi i nejasni PDF rasporedi idu kroz postojeći PDF.js/OCR modul u INDEX-u. Serverski OCR slika nije implementiran.
- Za potvrđene dokumente izbor je po redovima. Potvrda pojedinačnog dela ne zaključava preostale ispravne redove. Nejasne pozicije ostaju za proveru; nijedna alternativa nije automatski proglašena ekvivalentnom.
- Potvrđeni unosi se periodično sinhronizuju u lokalni INDEX dok je operater povezan. Centralni i lokalni panel nude izvoz potvrđenog JSON paketa. Zajednički **javni** katalog i dalje se ažurira pregledanim postupkom objave opisanom iznad. Ni Microsoft tokeni, originalne ponude, ni privatni registar ne kopiraju se na GitHub.

Originalni Lorberg PDF br. 332807, datum 16.12.2026, ispitan je lokalno u Chromiumu i preko serverskog tekstualnog parsera: 69 pozicija, 65 ranije objavljenih redova istog dokumenta, četiri nedostupne, nula lažnih konflikata. U samom testu nije bilo upisa ni ponovne objave. Original nije deo repozitorijuma. Ostali konkretni formati dobavljača i stvarna pošta zahtevaju završnu proveru nakon autorizacije.

Relevantne ponovljive provere:

```sh
node --test scripts/tests/test_nabavka_import.mjs server/graph/service.test.mjs server/graph/central.test.mjs
node scripts/tests/test_central_browser.mjs
```

Opcioni test stvarne ponude koristi isključivo original na uređaju: `DEMETRA_REAL_PDF` postaviti na privatnu putanju pa pokrenuti `node scripts/tests/test_nabavka_real_pdf.mjs`. Ne učitavati original u javne CI artefakte ili repo. Puna provera skena i centralnog interfejsa uključena je u ručni deploy workflow.

[Uputstvo za lokalno pokretanje](NABAVKA-GRAPH.md#lokalni-index-na-racunaru-bez-placenog-hostinga) i [dopuna provere kontakata](NABAVKA-CONTACTS.md#dopuna-22122026).
