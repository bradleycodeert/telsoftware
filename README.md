# Voorraadtelling boekwinkel

Software om de voorraad van een boekwinkel te tellen:

- **Telpagina voor telefoons** – scan ISBN/EAN-codes met de camera of met een USB/Bluetooth-barcodescanner en vul het aantal in.
- **Beheerpagina** – start tellingen, volg ze live, sluit ze af en exporteer ze naar Excel. Beheer de artikellijst.
- **Automatisch opzoeken** – titel, auteur en uitgever van boeken worden direct opgezocht in publieke databases. Voor andere artikelen wordt dat ook geprobeerd.

Alles draait op één computer in de winkel (Windows, Mac of Linux). Telefoons openen de telpagina via het wifi-netwerk. Er is geen account of abonnement nodig.

## Installeren en starten

1. Installeer [Node.js](https://nodejs.org) versie 22.13 of nieuwer (LTS-versie).
2. Open een terminal in deze map en voer eenmalig uit:
   ```bash
   npm install
   ```
3. Start de software:
   ```bash
   npm start
   ```
4. Open op de computer **http://localhost:3000/admin.html**.

In de terminal en onderaan de beheerpagina staat het adres voor de telefoons (bijv. `https://192.168.2.4:3443/`), met een QR-code.

## Werken met de software

1. **Telling starten**: vul op de beheerpagina een naam in (bijv. "Jaartelling 2026") en klik op *Telling starten*.
2. **Telefoons koppelen**: scan de QR-code op de beheerpagina. De telefoon moet op hetzelfde wifi-netwerk zitten.
   De eerste keer verschijnt een **certificaatwaarschuwing**. Kies *Geavanceerd → Toch doorgaan* (Android/Chrome) of *Toon details → Bezoek deze website* (iPhone/Safari).
   Dat is nodig omdat browsers de camera alleen via `https://` toestaan.
3. **Tellen**: kies de **categorie** waarin je telt (bijv. *Boeken Nederlands*), vul je naam in (en eventueel een locatie, zoals "Kast 3") en scan.
   Bovenaan het scherm staat altijd de categorie waarin je nu telt. Ga je naar een andere afdeling, kies dan daar een andere categorie. Een artikel dat nog openstaat, wordt eerst opgeslagen in de oude categorie.
   Scannen kan zo:
   - 📷 **Camera**: tik op het camera-icoon en richt op de streepjescode.
   - 🔌 **USB/Bluetooth-scanner**: scan gewoon. De scanner werkt als toetsenbord. Een USB-scanner kun je via een USB-C/OTG-adapter op de telefoon aansluiten. Ook een scanner aan een laptop of pc werkt, op dezelfde pagina.
   - ⌨️ **Handmatig**: typ de cijfers in en druk op Enter.

   Na het scannen zie je de titel en hoeveel exemplaren er al geteld zijn. Vul het **aantal** in en druk op *Opslaan* (of Enter).
   Scan je het volgende artikel terwijl het aantal-veld nog openstaat? Dan wordt het vorige artikel automatisch opgeslagen.
   Zet **Snel tellen** aan om elke scan direct als 1 stuk te tellen. Handig als je elk exemplaar los scant.
4. **Meerdere tellers tegelijk**: iedereen kan tegelijk tellen, ook op verschillende plekken. Per code worden alle registraties opgeteld.
5. **Fouten herstellen en verwijderen**:
   - Eén registratie aanpassen of verwijderen: op de telefoon onder *Laatst geteld* (✎ / ✕), of op de beheerpagina onder *Alle registraties*.
   - Een artikel **uit een categorie halen** (alle getelde stuks in die categorie, van alle tellers): scan het artikel op de telefoon in die categorie en tik op *🗑 Uit … verwijderen*, of klik op de beheerpagina onder *Per artikel* op ✕.
   - Verwijderen kan alleen in een open telling. Heropen een afgesloten telling eerst.
6. **Bekijken per categorie**: op de beheerpagina zie je per telling een tabel **Per categorie** met het aantal artikelen, stuks, de waarde en hoeveel artikelen nog geen prijs hebben. Klik op een categorie om alleen die artikelen te tonen. Klik op een kolomkop om te sorteren (nog een keer klikken = omgekeerd). Is iets in de verkeerde categorie geteld? Kies dan in de kolom *Categorie* de juiste categorie. Alle stuks van dat artikel worden verplaatst.
7. **Afsluiten en exporteren**: sluit de telling af op de beheerpagina en klik op *Exporteren naar Excel*. Het Excel-bestand heeft vier tabbladen:
   - **Per categorie**: totaal aantal artikelen, stuks en waarde per categorie, met eindtotaal. De formules rekenen mee als je in Excel nog prijzen aanvult.
   - **Telling**: per categorie en artikel de EAN/ISBN, titel, auteur, uitgever/merk, aantal, prijs en waarde, met filterknoppen om te sorteren en te filteren op categorie.
   - **Registraties**: elke losse scan, met tijd, categorie, teller en locatie.
   - **Info**: gegevens over de telling.

Valt de wifi even weg? Dan bewaart de telefoon de registraties tijdelijk en verstuurt ze automatisch zodra er weer verbinding is.

## Categorieën

Bij de eerste start zijn deze categorieën aangemaakt:

Boeken Nederlands · Boeken Engels · Boeken overige talen · Kinderboeken · Tweedehands boeken · Tijdschriften · Kantoorartikelen · Wenskaarten · Agenda's & kalenders · Hobby & creatief · Speelgoed · Cadeauartikelen · Servicebalie · Overig

Op de beheerpagina onder **Categorieën** kun je ze hernoemen, toevoegen, de volgorde wijzigen (↑ ↓) en verbergen (vinkje *actief* uit).
Een categorie die al in een telling gebruikt is, kun je niet verwijderen. Verberg hem dan, zodat de tellingen kloppen.
Registraties van vóór de categorieën staan onder *(geen categorie)*. Je kunt ze op de beheerpagina naar de juiste categorie verplaatsen.

## Titel en prijs opzoeken: wat kan wel en wat niet

| Soort artikel | Naam/titel | Prijs |
|---|---|---|
| Nederlandse en Vlaamse boeken | ✅ Via **Easy CB API** (TitelBank van het Centraal Boekhuis), met de **Koninklijke Bibliotheek** als reserve | ✅ Winkelprijs (vaste boekenprijs, incl. btw) via **Easy CB API** |
| Buitenlandse boeken | ✅ Meestal via **Open Library** of de KB | ⚠️ Meestal niet. Soms via Google Books (zie hieronder) |
| Levensmiddelen, snoep, drogisterij | ✅ Vaak gevonden via **Open Food Facts** / **Open Products Facts** | ❌ Niet beschikbaar |
| Overige artikelen (cadeau, kantoor, speelgoed) | ⚠️ Soms gevonden via **UPCitemdb** (gratis, max. ~100 opzoekingen per dag) | ❌ Niet beschikbaar |

Voor boeken die in Nederland en Vlaanderen verkrijgbaar zijn, komt de prijs dus automatisch mee. Voor overige artikelen bestaat **geen gratis publieke database met verkoopprijzen**, en ook niet met alle EAN-codes. De beste aanpak:

1. **Importeer een artikellijst uit je kassasysteem** (beheerpagina → *Artikelen* → *Artikellijst importeren*). Een Excel- of CSV-bestand met kolommen zoals `EAN`, `Titel`/`Omschrijving`, `Auteur`, `Uitgever`/`Merk` en `Prijs` is genoeg. Deze gegevens gaan altijd voor en zorgen dat prijzen en ook niet-boekartikelen direct goed zijn.
2. Wat niet in de artikellijst staat, wordt automatisch online opgezocht en bewaard. Een volgende scan van hetzelfde artikel is dan direct bekend.
3. Op de beheerpagina vult de knop *🔎 Ontbrekende gegevens opzoeken* alle artikelen in een telling zonder naam of prijs nog eens aan. Handig voor artikelen die geteld zijn voordat Easy CB werd toegevoegd. Eerder opgezochte boeken zonder prijs krijgen ook bij de volgende scan automatisch een prijs.
4. Onbekende artikelen of ontbrekende prijzen kun je aanvullen op de telefoon (*Naam / prijs aanpassen*) of op de beheerpagina (filter *alleen zonder naam of prijs*). Je kunt de prijs ook later in Excel invullen: de waardekolom rekent automatisch mee.

Wil je Google Books ook gebruiken (soms met prijs)? Maak dan een gratis API-sleutel aan in de [Google Cloud Console](https://console.cloud.google.com/apis/library/books.googleapis.com) en start met `GOOGLE_BOOKS_API_KEY=...`. Zonder sleutel blokkeert Google de aanvragen.

**Over Easy CB API** ([easycbapi.nl](https://easycbapi.nl/)): een gratis, onofficiële dienst die de openbare TitelBank-gegevens van het Centraal Boekhuis doorzoekbaar maakt. Er is geen account of sleutel nodig. De beheerder vraagt wel om bij geautomatiseerd gebruik een **contact-e-mailadres** mee te sturen. Vul dat in als `EASYCB_CONTACT` in het bestand `.env` (zie *Instellingen*). Het is geen officiële dienst van het CB en er is geen garantie dat hij blijft bestaan. Valt hij weg, dan werkt het opzoeken van titels gewoon verder via de KB en Open Library, maar zonder prijs. Verkoopprijzen in je kassasysteem blijven leidend: een geïmporteerde of handmatige prijs wordt nooit overschreven.

## Instellingen

Kopieer **`.env.example`** naar **`.env`** in deze map, vul de waarden in en herstart (`Ctrl+C`, dan `npm start`). Het bestand `.env` wordt niet in git opgenomen.

| Variabele | Standaard | Betekenis |
|---|---|---|
| `ADMIN_PASSWORD` | *(geen)* | Wachtwoord voor de beheerpagina, export en import (gebruikersnaam maakt niet uit). **Aanbevolen.** |
| `EASYCB_CONTACT` | *(geen)* | Je e-mailadres, meegestuurd naar Easy CB API zoals de beheerder vraagt. **Aanbevolen.** |
| `EASYCB_DISABLED` | | `1` = Easy CB API niet gebruiken |
| `PORT` | `3000` | Poort voor http (beheer op deze computer) |
| `HTTPS_PORT` | `3443` | Poort voor https (telefoons, camera) |
| `GOOGLE_BOOKS_API_KEY` | *(geen)* | Optioneel: Google Books als extra bron |
| `DATA_DIR` | `./data` | Map voor de database en het certificaat |
| `TLS_CERT` / `TLS_KEY` | *(zelf gemaakt)* | Eigen certificaat gebruiken in plaats van het zelfondertekende |
| `PUBLIC_URL` | *(automatisch)* | Adres voor de QR-code, als je de server via een eigen domein aanbiedt |
| `DISABLE_HTTPS` | | `1` = alleen http starten |

## Gegevens en back-up

Alle gegevens staan in **`data/voorraad.db`** (SQLite). Maak hier een kopie van als back-up. Verwijder je deze map, dan begin je met een lege database.

## Techniek

- Node.js + Express, met de ingebouwde SQLite-database van Node (`node:sqlite`, geen extra database nodig)
- Camerascanning: [html5-qrcode](https://github.com/mebjas/html5-qrcode) (EAN-13, EAN-8, UPC). Gebruikt de snelle ingebouwde barcode-detector van de browser als die er is
- Excel: [ExcelJS](https://github.com/exceljs/exceljs)
- ISBN-10 wordt automatisch omgezet naar ISBN-13 en UPC-A naar EAN-13, zodat hetzelfde artikel altijd onder één code wordt geteld. Codes met een ongeldig controlecijfer worden geweigerd.

```
server.js          webserver en API
src/db.js          database (tellingen, registraties, artikelen)
src/codes.js       controle en omzetting van ISBN/EAN-codes
src/lookup.js      opzoeken in publieke databases
src/excel.js       Excel-export en import van artikellijsten
public/index.html  telpagina (telefoon)
public/admin.html  beheerpagina
```
