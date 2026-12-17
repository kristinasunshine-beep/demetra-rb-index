# Microsoft Graph servis — pripremljen, nije aktiviran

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
