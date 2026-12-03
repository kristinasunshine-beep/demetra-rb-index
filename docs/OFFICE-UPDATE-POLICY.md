# Pravila pregledanog ažuriranja kataloga

Ovaj protokol važi za poslovni i privatni ChatGPT sa povezanim GitHub dodatkom koji ima pristup za čitanje i upis u `kristinasunshine-beep/demetra-rb-index`. Obrada i objava novih priloga ne zavise od poslovnog računara, njegovog terminala, NAS-a, novog OAuth povezivanja ili ručnog pokretanja Actions-a. Poslovni jutarnji skener i dalje koristi svoj odobreni izvor i privatnu evidenciju; privatni razgovor može koristiti dokumente dostavljene direktno u taj razgovor.

## Šta se čuva

Pre svakog upisa pročitaj **aktuelni main** i ovaj dokument. Postojeća baza je potvrđena polazna osnova. Sačuvaj sve postojeće biljke, rasadnike, ponude, identifikatore, parametre, fotografije i finansijske dokaze. Nova cena iz novog ili sadržajno izmenjenog dokumenta predstavlja **novu izvornu verziju ponude**; ne prepisuj istorijsku cenu. Druga dimenzija, oblik, isporuka ili obračunska jedinica jeste posebna varijanta. Noviji dokument ne briše druge biljke iz prethodnog dokumenta.

Dozvoljene ciljne datoteke su samo:

- `data/kataloske-stavke.json`
- `data/biljke.json`
- `data/rasadnici.json`
- `data/price-sync-status.json`
- `scripts/catalog-scope.json`
- `scripts/price-sources.json`

Manifest `data/reviewed-update.json` je mali transportni dokument, a ne nova baza. Ne menjaj aplikacioni kod, dizajn, tipografiju, mobilni prikaz, Brzu preporuku, Moju ponudu, Excel generatore, fotografije, workflow ili zaštitne skripte u redovnom postupku. Posebna infrastrukturna revizija zahteva zaseban nalog vlasnice. Fotografije imaju svoj postojeći postupak.

## Pregled dokumenta i privatnost

Pregledaj sve relevantne stranice i sheetove samo novih ili izmenjenih priloga. Poslovni originali ostaju privatni i samo za čitanje. Nikada ne šalji originalne PDF/XLSX/fotografije, privatne putanje, podatke za prijavu, tokene, privatne beleške ili kontaktne podatke u javni repozitorijum.

Za svaku novu ponudu proveri rasadnik/zemlju, puni latinski naziv i kultivar, stvarno ponuđene parametre (odvojeno od traženih), jedinicu, jediničnu cenu (ne zbir reda), izvornu valutu, datum/period i uslove. Zadrži doslovan dokaz mere i njenu stvarno označenu osu; ne izmišljaj visinu, obim, jedinicu ili datum. Mesec, godina ili period ostaju tog nivoa preciznosti. Datum obrade nije datum ponude. Količina u dokumentu nije današnji lager.

Originalni SHA-256 dobija se iz stvarnih bajtova priloga u podržanoj analizi datoteka u razgovoru ili iz već potvrđene privatne evidencije. Ne izmišljaj hash iz vidljivog teksta/slike. Zapiši samo neosetljiv naziv dokumenta, njegov hash, stranicu/red ili sheet/red/ćeliju i dozvoljene relevantne dokaze; javni dokaz ne zahteva privatnu putanju. GitHub namerno nema pristup privatnom originalu: algoritamske provere potvrđuju doslednost pregledanih podataka, a ne samostalno čitanje nedostavljenog originala. Nepotvrđene stavke čuvaj privatno sa konkretnim razlogom i nastavi potvrđene dopune.

Nove i promenjene cene podležu EUR-only politici. Ne menjaj valutu oznakom, ne konvertuj samostalno druge valute, ne pozivaj NBS i ne osvežavaj `exchange-rates.json`. Postojeći istorijski iznosi, konverzije i dokazi ostaju netaknuti. Ranije posebno odobrene konverzije paketa od 30.11.2026. ostaju kompatibilne; to nije trajna dozvola za nove konverzije.

## Stvarno podržani alati

Postupak koristi postojeće funkcije povezanog GitHub dodatka: `fetch`, `fetch_file`, `create_blob`, `create_tree`, `create_commit`, `update_ref`, `compare_commits` i `fetch_workflow_job_logs`. Nazivi mogu imati prefiks dodatka. Pre rada proveri dostupne funkcije u toj konkretnoj sesiji; repozitorijum ne može dati alate drugom nalogu niti zameniti nedostajuću analizu priloga. Ne traži rutinsko ponovno povezivanje već odobrenog naloga.

Za JSON GET čitanje koristi osnovu `https://api.github.com/repos/kristinasunshine-beep/demetra-rb-index/`:

1. `git/ref/heads/main` daje tačan osnovni commit **B**.
2. `git/commits/B` daje osnovno stablo; `git/trees/<tree>?recursive=1` daje Git blob SHA i veličinu datoteka. Proveri `truncated=false`.
3. `contents/<path>?ref=B` ili `fetch_file` čita male registre/potrebne opsege redova. Za identitete koristi `scripts/catalog-scope.json`, `data/rasadnici.json` i po potrebi `data/biljke.json`/sinonime. Ne povezuj različite kultivare približnim nazivom. Botanički sinonim proveri pre uvođenja novog ID-ja.
4. `actions/runs?head_sha=<commit>&per_page=20` pronalazi push-runove. `actions/runs/<run>/jobs?per_page=100` daje job ID; log pročitaj funkcijom `fetch_workflow_job_logs`. Filteri `/actions/workflows/...` ili sirovi binarni logs download nisu nužni.

Ne pokušavaj da kroz model kopiraš ili rekonstruišeš celu veliku bazu radi hashiranja. Schema 2 računa kompletne SHA-256 i završne bajtove na GitHub runneru. Git blob SHA iz stabla je očekivana identifikacija ulaza; nije SHA-256. Nije potreban `workflow_dispatch`, PAT, dodatni OAuth, browser upload ili lokalni terminal.

## Mali pregledani manifest — schema 2

Koristi `schemaVersion: 2`, `mode: "apply"`, tačan `baseCommit: B`, `reviewedOfferIds` i `files`. `reviewedOfferIds` mora tačno navoditi dodate ili izričito popravljene ponude. Svaka datoteka ima:

- `path`: jedna od šest dozvoljenih putanja;
- `beforeBlobSha`: tačan Git blob SHA te datoteke iz stabla B;
- `format`: `compact` ili `pretty2`;
- `operations`: pregledane operacije sa `op`, nizom `path`, `value` i po potrebi `offerId`.

Klijent **ne izračunava** `beforeSha256` niti `afterSha256` u schema 2. GitHub računa obe vrednosti nad celim stvarnim UTF-8 fajlom, uključujući završni novi red. Schema 1 sa oba puna SHA-256 ostaje podržana za postojeću poslovnu automatizaciju.

Manifest je ograničen na 4 MiB, najviše šest različitih datoteka i 10.000 operacija po datoteci. Za registre su tačne append putanje: `scripts/catalog-scope.json`: `["plants","-"]`, `["nurseryIds","-"]`, `["sources","-"]`; `scripts/price-sources.json`: `["scope","allowedPlantIds","-"]`, `["scope","allowedNurseryIds","-"]`. Novi scope plant ima isti ID i latinski naziv kao biljka i neprazan `offerEvidence` sa postojećim modelom izvornog occurrence-a. Novi scope source ima samo `id`, puni `sha256` i `kind: "private_offer"`, vezan za dokaz dodate ponude. Ne dodaj online cenovni izvor; postojeća lista `sources` u price-sources ostaje nepromenjena.

Dozvoljeni unosi su `add` na kraj odgovarajućih nizova (`["offers","-"]`, `["plants","-"]`, `["nurseries","-"]` i usklađeni registri). Nema brisanja, proizvoljnog prepisivanja ili izvršnog koda. Novi rasadnik/biljka moraju imati stvarnu pregledanu ponudu; novi ID mora biti jedinstven, a naziv tipografski usklađen. Registri obuhvata i allowed ID-jevi moraju biti ažurirani u istom manifestu. Ista izvorna stranica/ćelija i varijanta ne smeju biti ponovo dodate drugim ID-jem ili pod preimenovanim dokumentom; cena ne menja identitet izvornog reda. Poštuj `scripts/catalog-exclusions.json`, skrivene i superseded zapise.

Nova EUR ponuda ima najmanje proverene `id`, `plantId`, `nurseryId`, pozitivni numerički `price`, `currency: "EUR"`, `sourceAmount` jednak ceni, `sourceCurrency: "EUR"`, nenultu tekstualnu `unit`, `dataOrigin: "rasadnici-ponude-zip"`, `sourceEvidence` sa `sourceFile`, `sourceSha256`, stranicom ili sheetom i redom, i `priceEvidence` sa istim hashom, iznosom i valutom. Dodaj sve relevantne parametre i datumske dokaze prema univerzalnom modelu postojeće kartice. Praznu meru ne dopunjuj pretpostavkom; ne dodaj fotografiju kroz ovaj mehanizam. Ostala pravila proverava postojeći validator aplikacije.

Dozvoljen je `replace` korenskog `updatedAt`. Zamena celog statusa mora zadržati `schemaVersion: 1`, `sourceReadable: true`, `verificationScope: "new-or-changed-materials"` i istorijski `lastFullArchiveReview`; ne sme izmišljati nov potpuni pregled arhive. Izuzetak za postojeću ponudu ostaje samo pregledana dopuna praznog `additionalParameters` tačnom postojećom `specification`, sa oznakom da osa nije navedena i tačnim `offerId`. Nijedno postojeće finansijsko polje se ne menja.

## Slanje i automatska priprema

1. Napravi UTF-8 blob samo malog manifesta (`create_blob`); `create_tree` koristi neizmenjeno osnovno stablo B i menja samo `data/reviewed-update.json`.
2. Napravi commit **M** sa **jednim roditeljem B** (`create_commit`). Proveri roditelja i diff: tačno jedan manifest, bez drugih promena.
3. Ponovo pročitaj main. `update_ref(branch_name="main", sha=M, expected_sha=B, force=false)` je jedini dozvoljeni upis. Ako je B zastareo, ponovo preuzmi registre, proveri duplikate i pripremi manifest na novom B. Ne menjaj samo polje base bez ponovnog usklađivanja.
4. Taj stvarni push automatski pokreće `update-prices.yml`. Workflow proverava poreklo M, aktuelni main, blobove, operacije, očuvanje svih postojećih objekata i finansijskih dokaza, reference, izuzetke, valute, ceo katalog, stvarni renderer kartica i relevantne testove Moje ponude/Brze preporuke/fotografskog prikaza. Ne oslanja se na lokalno pripremljenu celu bazu.
5. Uspešan workflow pravi kandidatski commit **D**, roditelj **M**, samo na novoj grani `reviewed-data-<run>-<attempt>`. Ne pomera main. Neuspešan test ne daje dozvolu za promociju.
6. U uspešnom job logu pročitaj red `DEMETRA_REVIEWED_RECEIPT {...}`. Sadrži B/M/D, stablo D, Git blob i SHA-256 manifesta, šest pre/posle Git blob/SHA-256 parova, tačan diff, broj zapisa i rezultate nepromenljivosti. Runner nezavisno ponavlja manifest na bajtovima B i poredi ih sa stvarnim D. Privatne originale ili putanje ne uključuje u rezultat.

## Završni upis bez zastarevanja

Povezana GitHub aplikacija, posle provere uspešnog run-a i kandidata, jedina pomera main fast-forward sa `expected_sha` i `force=false`. Pripremni workflow nikada sam ne pomera main.

Pre promocije povezana aplikacija mora proveriti da je pripremni run za M **success**, da je kandidatska grana za taj run zaista D, da `git/commits/D` ima tačno jednog roditelja M, da stablo odgovara rezultatu, a GET `compare/M...D` preko `fetch` sadrži **tačno** prijavljene dozvoljene podatkovne promene. Možeš koristiti i `compare_commits`; ako taj omotač vrati internu grešku, koristi navedeni podržani GET, bez ponovnog povezivanja naloga. Proveri blob SHA svakog promenjenog fajla u Git stablu D prema receipt-u, ne preuzimajući celu bazu. Proveri nepromenjen Git blob manifesta, pregledane ID-jeve i razumne brojeve/dopune prema pregledanom dokumentu. Ne veruj rezultatu iz drugog run-a ili neuspelog pokušaja.

Ponovo pročitaj main: mora biti **M**. Tada `update_ref(branch_name="main", sha=D, expected_sha=M, force=false)`. Nikada force, zastarela cela baza ili automatsko spajanje konkurentnih privatnih/poslovnih paketa. Ako se main pomerio (uključujući fotografsku automatizaciju), D se ne promoviše; ponovi usklađivanje i pripremu na novoj osnovi. Normalni fast-forward uslov na GitHub-u dodatno odbija divergentni upis.

Završnu promociju namerno radi **povezana aplikacija**: push napravljen običnim workflow `GITHUB_TOKEN` tokenom ne pokreće pouzdano naredni push deployment. Nema novih tajni ili širenja ovlašćenja. Izvor: [GitHub pravila za pokretanje workflow-a](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow).

## Potvrda javne objave

Push D preko dodatka pokreće normalni `deploy.yml`. Sačekaj uspeh run-a **za D**, ne starog run-a M. Zatim `verify-reviewed-publication.yml`, pokrenut događajem `workflow_run`, proverava stvarne javne bajtove `index.html`, service-worker-a i svih pet javnih JSON datoteka prema D, uz ponovno proveravanje kartica pregledanih offer ID-jeva iz javnog renderer-a. Nema browser-a, lokalnog računara ili ručnog dispatch-a. Provera koristi ponovljene javne HTTP zahteve zbog mogućeg kašnjenja Pages keša.

Run za proveru može imati head SHA aktuelne podrazumevane grane; pronađi ga u `actions/runs?per_page=30` po nazivu, događaju `workflow_run` i pripadajućem pokretanju. Log mora sadržati `DEMETRA_REVIEWED_PUBLICATION` sa `status: "verified"`, **candidateCommit: D**, očekivanim hashom manifesta, javnim hashovima, brojevima i proverenim karticama. `skipped` ili `superseded` nisu potvrda objave. Ako se main ili javni podaci u međuvremenu promene, proveri noviji validan deployment; nikada ne izmišljaj uspeh.

Tek tada u privatnoj evidenciji/publication-queue označi paket `published_verified` sa commitom D i dokazom. Razlikuj pregledano, pripremljeno, commit-ovano i stvarno objavljeno. Oba naloga koriste isti javni protokol; privatnu lokalnu evidenciju drugog naloga ne pretpostavljaj dostupnom. Duplikate sprečavaju aktuelni main, izvorni dokaz i validatori, a ne pretpostavka o deljenju privatnih foldera.

## Praktična provera bez izmišljenih podataka

Za infrastrukturni test pošalji schema 2 manifest sa `mode: "verify-only"`, aktuelnim B, `reviewedOfferIds: []` i `files: []`. To prolazi iste provere cele postojeće baze, priprema prazan commit D (stablo identično M), dozvoljava App fast-forward i stvarni Pages/public-byte test. Ne unosi biljke, ponude, cene, datum provere poslovnog izvora ili fiktivni lager. Produkcioni `apply` i dalje zahteva pregledane operacije; prazna dopuna nije zamena za stvarni posao.

## Poslovni raspored i izveštavanje

Postojeća poslovna automatizacija ostaje ponedeljak–petak, 08:45, Europe/Budapest. Skener `scan_new_materials.mjs`, privatni morning i publication-queue ostaju kompatibilni. Ne pravi duplu automatizaciju i ne ponavljaj pregled neizmenjenih starih dokumenata. Ako nema novih/prerađenih materijala ili potvrđenih neobjavljenih dopuna, nema upisa u repozitorijum i nema novog datuma provere starih cena.

Izveštaj navodi B/M/D, nove ili izmenjene dokumente, nove biljke/ponude/rasadnike, konkretne nerazjašnjene stavke, rezultate testova, deployment i stvarnu javnu potvrdu. Ako nema novih materijala: „Nema novih poslovnih materijala. Katalog je nepromenjen.“

Repozitorijum ne može ograničiti ovlašćenog vlasnika da zaobiđe ovaj postupak direktnom izmenom main-a. Ovaj mehanizam sprečava nedozvoljene promene kroz pregledani kanal i odbija konflikte; ne uklanja postojeće zaštite radi lakšeg upisa.
