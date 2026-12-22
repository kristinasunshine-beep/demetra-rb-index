# Microsoft Graph servis — pripremljen i povezan sa lokalnim INDEX-om, nije aktiviran

**Aktuelno stanje 22.12.2026:** pogledati završni odeljak za lokalni interfejs i nove testove; prethodni odeljci dokumentuju ranije faze.

Stanje 17.12.2026: `server/graph/service.mjs` je samostalan Node 24 HTTP servis bez dodatnih paketa. Podrazumevani režim je pregled zahteva bez Microsoft poziva. Podržava pripremu nacrta, a posle zasebne IT autorizacije i aktivacije kreiranje Outlook nacrta, čitanje inbox-a i preuzimanje Excel/PDF priloga. **Slanje nije implementirano**: ne postoji podešavanje koje ga uključuje; svi send putevi vraćaju zabranu. Javna Nabavka se ne povezuje automatski sa ovim servisom.

## Pokretanje bez Microsoft naloga

Kopirajte `server/graph/.env.example` u privatnu putanju van repozitorijuma i web foldera. Napravite nasumičan `DEMETRA_API_TOKEN` od najmanje 32 znaka i čuvajte ga samo tamo. Ostavite `DEMETRA_GRAPH_LIVE=false`.

```sh
node --env-file=/privatna/putanja/demetra.env server/graph/service.mjs
node --test server/graph/service.test.mjs
```

Podrazumevano sluša samo `127.0.0.1:8787`. `/health` vraća minimalni status; sve `/api/*` operacije zahtevaju `Authorization: Bearer <operator-token>`. CORS prihvata samo tačne origin vrednosti iz okruženja; nije zamena za autentifikaciju. Ne stavljati operaterski token, tenant secret ili Graph token u HTML, JavaScript, localStorage, GitHub Actions logove ili javni katalog. Git ignore isključuje environment datoteke, privatne sertifikate i privatni direktorijum; to ne zamenjuje pregled promena pre commita.

## API

| Putanja | Namena |
| --- | --- |
| `GET /health` | Minimalna provera rada, bez tajni i adrese sandučeta |
| `GET /api/status` | Autorizovan status aktivacije |
| `POST /api/drafts` | Pregled; Microsoft nacrt samo uz `createDraft: true` i live konfiguraciju |
| `GET /api/messages?skip=0` | 25 poruka iz inbox-a fiksnog sandučeta; vraća `nextSkip` |
| `GET /api/messages/{id}/attachments` | Metapodaci priloga; `incomplete` označava nepotpunu stranicu |
| `GET /api/messages/{id}/attachments/{id}` | Do 10 MB, dozvoljeni Excel/ODS/PDF prilozi, base64 i SHA-256 |

Telo nacrta: `requestId`, `recipient`, `subject`, `body`, `attachment: {name, contentBytes}`, opciono `createDraft`. Request ID počinje sa `RFQ-`, subject ga sadrži, prilog se zove `<requestId>.xlsx` i ima najviše 2 MB. Prihvaćen je jedan primalac iz serverske dozvoljene liste. Ne postoji promena pošiljaoca iz klijenta. Pregled ne šalje dokument Microsoftu. XLSX potpis u servisu je osnovna kontrola paketa; detaljna validacija dokumenta i redova pripada lokalnom uvozu/izvozu.

Ne vrše se automatska ponavljanja POST zahteva. Ako odgovor na kreiranje nacrta izostane, operater prvo proverava Outlook Drafts po RFQ oznaci; ne ponavlja slepo zahtev. Zaštita istovremenog kreiranja traje u jednom procesu; trajni registar idempotentnosti i privatni dnevnik operacija potrebni su pre automatizacije pouzdanog masovnog toka. Prilozi/poruke se ne čuvaju na disku ovog servisa, niti se automatski dodaju katalogu.

## Šta IT mora da potvrdi

1. Postojeći odgovarajući Exchange Online nalog/licencu i tačno sanduče koje sme da se koristi. Lokalni Exchange ili privatni Outlook nalog nije ovde potvrđen kao kompatibilan.
2. Entra aplikaciju, tenant ID, client ID i privatni credential; servis trenutno koristi client secret iz okruženja. IT postavlja i rotaciju/istek credential-a.
3. Dodelu pristupa samo određenom sandučetu preko Exchange Application RBAC, sa ulogom za čitanje i kreiranje nacrta (`Application Mail.ReadWrite`). Ne tražiti Mail.Send. `Mail.ReadWrite` za ovu operaciju i odvojeno slanje potvrđeni su u [Microsoft dokumentaciji za nacrte](https://learn.microsoft.com/en-us/graph/api/user-post-messages?view=graph-rest-1.0).
4. Proveru dozvoljenog i nedozvoljenog sandučeta, kao i postojećih Entra grantova: širok Entra grant može proširiti pristup i pored užeg RBAC opsega. Pratiti [Exchange Application RBAC](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac); servisna fiksna adresa sama po sebi ne ograničava dozvole aplikacije u Microsoftu. Za uobičajene Entra application permission grantove potreban je [administratorski consent](https://learn.microsoft.com/en-us/graph/auth-v2-service).
5. Tek nakon potvrde uneti privatne vrednosti `GRAPH_*`, tačne dozvoljene primaoce/origine i postaviti live režim. Kreiranje stvarnog nacrta/čitanje sandučeta nisu izvršeni u ovom radu.

## Hosting i troškovi

Nijedan hosting nalog, plaćeni plan, kartica ili Azure billing subscription nije aktiviran. Servis može raditi lokalno na postojećem računaru bez nove hosting pretplate. Za stalni mrežni rad potreban je izabrani postojeći server ili besplatan hosting koji stvarno podržava dugotrajniji Node HTTP proces; GitHub Pages služi samo javne statičke datoteke. Ovaj Node servis nije neposredno Supabase Edge/Deno ili Cloudflare Worker paket.

Pre javne aktivacije operator mora obezbediti HTTPS reverse proxy, ograničenje zahteva, privatno okruženje sa tajnama, odgovarajuću autentifikaciju operatera, način rada kad računar/hosting spava i privatni trajni registar nacrta ako se uvede automatizacija. HOST se menja sa loopback-a samo iza takve zaštite. Nisu kreirane zakazane obrade ni javni endpoint.

Korišćene standardne mail operacije nisu navedene kao metered API u [aktuelnom Microsoft spisku](https://learn.microsoft.com/en-us/graph/metered-api-list). To ne potvrđuje licencu konkretnog naloga niti garantuje besplatan budući hosting. Trenutni dodatni aktivirani trošak je 0; uslovi izabranog hostinga moraju se proveriti pre aktivacije.

Izvršeno je 12 testova sa stvarnim lokalnim HTTP zahtevima i simuliranim Microsoft odgovorima: autentifikacija, CORS, isključen live/send, pregled, dozvoljeni primaoci, fiksno sanduče, token cache, throttling, prilozi i greške bez otkrivanja tajni. Nije izvršen stvarni token zahtev, nacrt, čitanje inbox-a ili slanje mejla.


## Centralni servis (nova priprema)

Centralni API je dodat u isti proces; prethodni legacy send endpoint ostaje zabranjen. Prethodni opis režima bez slanja važi za legacy API i podrazumevanu konfiguraciju. Aktivacija centralnog slanja zahteva odvojenu IT autorizaciju za Mail.Send, fiksno office@demetrarb.com sanduče, privatni direktorijum i DEMETRA_SEND_ENABLED=true. Ne aktivirati pre testiranja. DEMETRA_PRIVATE_DIR mora biti apsolutna putanja van repozitorijuma, na trajnom privatnom disku (0700 na Linuxu); samo jedna instanca procesa sme koristiti isti direktorijum. DEMETRA_POLL_SECONDS=120 podrazumevano za autorizovan servis, najmanje 60; 0 je namerna pauza. Privatni registar čuva zahteve, odabrane primaoce, kontrolne otiske dokumenata, statuse i potvrđene podatke. Arhivira originalne priloge, prepoznaje odgovore po RFQ oznaci i adresi, ne šalje ponovo zahtev nejasnog ishoda. 202 znači prihvaćeno od Graph-a, ne dokaz isporuke. Skeniranje je ograničeno na 1000 najnovijih poruka; partial znači da je potrebna dodatna obrada. PDF koristi automatski serverski tekstualni pregled i lokalni OCR; nejasan dokument je izuzetak. API ne objavljuje privatni katalog u javni GitHub.

Autorizovani API (Bearer token, ne stavljati u javni JS):

- POST /api/central/requests — items (offerId, plantId, latinName, parameters, quantity), recipients (nurseryId, email); generiše Excel bez cena.
- POST /api/central/requests/{id}/send — approve:true, recipientEmails tačno iz registrovanog zahteva.
- GET /api/central/requests, /api/central/status — evidencija i status.
- POST /api/central/poll, GET /api/central/inbox — preuzimanje i pregled odgovora.
- GET /api/central/attachments/{id} — privatni original i pregled.
- POST /api/central/attachments/{id}/confirm — approve:true, date, rows (sheetIndex:row) za RFQ Excel; za PDF/izuzetak batch ručno potvrđen prema originalu.
- GET /api/central/catalog — potvrđeni dodatni zapisi za ovlašćene klijente; istorija se ne prepisuje.

Preostaje povezivanje javnog INDEX interfejsa preko privatne autentifikovane instalacije/reverse proxy-ja, test sa stvarnim sandučetom, serverski OCR, udaljeni backup privatnog diska i odobrenje politike objave. Ne stavljati tokene u GitHub Pages. Nije izvršeno stvarno slanje niti preuzimanje pošte.

## Lokalni INDEX na racunaru bez placenog hostinga

Dopuna 22.12.2026. (novije od ranijeg opisa): centralni panel je povezan sa servisom i preko iste web aplikacije **na loopback adresi**. Nema novog hosting naloga, udaljenog rezervnog skladišta ili pretplate. GitHub Pages ostaje postojeći javni interfejs; na internetu nema javnog endpointa za poštu.

1. Instalirati besplatni Node.js 24 na radnu stanicu i preuzeti aktuelni repozitorijum. U korenu repozitorijuma pokrenuti `node scripts/prepare-nabavka-runtime.mjs` za lokalne PDF/OCR biblioteke. Besplatni Poppler (`pdftotext`) je opcioni dodatak za serversko tekstualno čitanje PDF-a. Skenovi koriste PDF/OCR u pregledaču.
2. Napraviti **privatni** direktorijum na računaru van GitHub foldera i file `demetra.env` van repozitorijuma (na Linuxu direktorijum 0700; na Windowsu ograničiti pristup ACL-om). Kopirati primer `server/graph/.env.example`. Operaterski token generisati lokalno naredbom iz primera; ne slati ga u chat, GitHub ili mejl.
3. U privatnom environment fajlu postaviti `DEMETRA_LOCAL_UI=true`, `HOST=127.0.0.1`, `PORT=8787`, `DEMETRA_PRIVATE_DIR` na apsolutnu privatnu putanju, `DEMETRA_API_TOKEN` i dozvoljene poslovne primaoce `GRAPH_ALLOWED_RECIPIENTS`. Ostaviti `DEMETRA_GRAPH_LIVE=false`, `DEMETRA_SEND_ENABLED=false`, `DEMETRA_POLL_SECONDS=0` za test bez Microsofta.
4. Na Windowsu, primer pokretanja iz PowerShell-a (prilagoditi stvarnoj privatnoj putanji):

```powershell
node --env-file="$env:USERPROFILE\DemetraPrivate\demetra.env" server/graph/service.mjs
```

5. Otvoriti `http://127.0.0.1:8787/` → Nabavka → Centralna nabavka, uneti lokalni operaterski token. Izabrati biljke i primaoce pa pripremiti centralni Excel zahtev. Slanje nije omogućeno u testnom režimu. Odjava uklanja token iz memorije. Centralni servis i pregledač moraju raditi na računaru; nakon zatvaranja procesa nema automatskog prijema.

### Aktivacija poslovne pošte (IT obaveza)

Tek po potvrdi odgovarajuće postojeće Exchange Online licence i administratorskog ograničenja na `office@demetrarb.com` popuniti privatne Graph vrednosti. Za slanje je potrebna dodatna, namenski ograničena autorizacija Mail.Send; za čitanje i eventualne nacrte odgovarajuće dozvole iz ovog dokumenta. Prvo testirati zaseban odobren probni primalac i inbox, proveriti da pristup drugim sandučićima nije moguć, pa tek onda uključiti `DEMETRA_GRAPH_LIVE=true`, `DEMETRA_SEND_ENABLED=true` i po želji interval skeniranja od najmanje 60 s. Slanje iz UI-a zahteva izričitu potvrdu konkretnih adresa. Razlikovati Graph prihvatanje od isporuke.

Centralni registar se lokalno čuva na istom postojećem računaru, ne na novom hostingu. CSV/Excel/PDF privatni originali ne idu u GitHub. Potvrđeni JSON preuzima se za postojeći pregledani postupak objave u javnom katalogu; javno objavljivanje iz privatne pošte nije automatski dozvoljeno. Lokalni računar mora biti uključen za stalno skeniranje.

Provere 22.12.2026: UI i centralni API testirani su stvarnim HTTP zahtevima, realnim XLSX formatom i simuliranim Graph-om. Testira se eksplicitna potvrda, pojedinačni primalac, preuzimanje, duplikati, upis i vidljivost cene, sinhronizacija i odsustvo tokena u memoriji za trajno čuvanje u pregledaču. Nula stvarnih Microsoft poziva. Za stvarno sanduče autorizacija i test nisu izvršeni.


## Automatska obrada bez ponovnog uvoza (R9)
Nakon jednokratne autorizacije poslovnog sandučeta i pokretanja privatnog servisa, proveravanje inboxa se pokreće odmah i potom na 120 sekundi (0 je namerna pauza). Original se arhivira sa SHA-256; proveravaju se izdavač, format, valuta, identitet, parametri, cena i datum. Ispravni redovi automatski dobijaju privatne ponude i kartice (novi jedinstveni botanički naziv ili postojeća kartica). Nema rutinskog ručnog učitavanja, biranja redova niti potvrde. Namerni ručni uvoz ostaje odvojen.
- Excel i tekstualni PDF se obrađuju na serveru; za skenove je predviđen lokalni Poppler (pdfinfo, pdftoppm, pdftotext) i Tesseract, instalirani jednom na poslovnom računaru. OCR sa nedovoljnom pouzdanošću ide u izuzetke, ne izmišlja podatke. Podržani su jasno strukturisani formati; nečitljiv, nepoznat ili dvosmislen prilog ostaje arhiviran za proveru.
- Datum izdavanja iz nedvosmislenog polja ima prednost. Ako datum nije naveden, evidentira se datum prijema, jasno označen kao takav; kontradiktorni/nevažeći datumi se izdvajaju. RFQ datum zahteva nije datum ponude.
- Lorberg: nova ponuda nema poređenje sa tuđom ponudom. Prava revizija ima isti broj/rasadnik/projekat; kompletni prethodni redovi se čuvaju u privatnoj arhivi. Nepromenjeni se ne dupliraju, izmenjeni se evidentiraju kao novi istorijski zapis, a izostavljeni nisu dokaz nedostupnosti. Zaključak o alternativi ne znači zamenu tražene stavke. Otvoreni redovi povezani su direktno sa karticama iz centralnog pregleda. Originalna specifikacija se čuva, bez nagađanja mera.
- Izuzeci (nepoznat pošiljalac, nejasan podatak, konflikt, nečitljiv format) ne upisuju neproverene cene. Operater ne mora ponovo da učitava sačuvani dokument. Privatni unos se sinhronizuje u lokalni INDEX; **nije objavljivanje cena na javnom GitHub Pages**. Izbor primalaca i odobrenje slanja zahteva ostaju namerne korisničke akcije; nema automatskog slanja bez potvrde. Microsoft dozvola i trajno pokrenut servis su jednokratni infrastrukturni uslovi, ne koraci po ponudi.
