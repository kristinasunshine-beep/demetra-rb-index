import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createContext, Script } from 'node:vm';

// Run the actual HTML renderer. No browser, external packages or fixed record count.
export async function verifyPanels(root) {
  const [html, plantFile, nurseryFile, offerFile, reviewFile] = await Promise.all([
    readFile(join(root, 'index.html'), 'utf8'),
    readFile(join(root, 'data/biljke.json'), 'utf8'),
    readFile(join(root, 'data/rasadnici.json'), 'utf8'),
    readFile(join(root, 'data/kataloske-stavke.json'), 'utf8'),
    readFile(join(root, 'scripts/archive-measurement-axes.json'), 'utf8')
  ]);
  const plants = JSON.parse(plantFile);
  const nurseries = JSON.parse(nurseryFile);
  const offers = JSON.parse(offerFile);
  const reviewsById = new Map(JSON.parse(reviewFile).records.map(record => [record.id, record]));
  const core = html.match(/\/\/ BEGIN CATALOG CORE\n([\s\S]*?)\/\/ END CATALOG CORE/);
  const start = html.indexOf('const $ = (id)');
  const end = html.indexOf('function openRecord(id)');
  assert(core && start >= 0 && end > start, 'Nije pronađen stvarni renderer kartica u index.html.');
  const elements = new Map();
  const document = {
    baseURI: 'https://example.test/demetra-rb-index/',
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, { innerHTML: '', textContent: '' });
      return elements.get(id);
    }
  };
  const catalog = {
    schemaVersion: offers.schemaVersion, sourcePolicy: offers.sourcePolicy, updatedAt: offers.updatedAt,
    plants: plants.plants, nurseries: nurseries.nurseries, offers: offers.offers
  };
  const context = createContext({ URL, atob: globalThis.atob, document, catalogJSON: JSON.stringify(catalog) },
    { codeGeneration: { strings: false, wasm: false } });
  const run = code => new Script(code).runInContext(context, { timeout: 15000 });
  run(core[1] + '\n' + html.slice(start, end) + '\nstate.catalog = validateImport(JSON.parse(catalogJSON)).data;');
  const data = JSON.parse(run('JSON.stringify(state.catalog)'));
  const byId = new Map(data.offers.map(offer => [offer.id, offer]));
  const originalById = new Map(offers.offers.map(offer => [offer.id, offer]));
  const hiddenStatuses = new Set(['needs_review', 'superseded']);
  const active = data.offers.filter(offer => !hiddenStatuses.has(offer.recordStatus));
  const hidden = data.offers.filter(offer => hiddenStatuses.has(offer.recordStatus));
  const seen = new Set();
  // Verify the real renderer for all precision levels and prevent check dates masquerading as source dates.
  const dateCases=[
    [{sourceDate:'2026-08-19',sourcePeriod:'2026-08'},'day','2026-08-19'],
    [{sourceDate:'',sourcePeriod:'2026-08'},'month','avgust 2026.'],
    [{sourcePeriod:'2025'},'year','2025.'],
    [{sourcePeriod:'2025/2026'},'period','2025/2026'],
    [{checkedAt:'2026-11-30'},'unknown','Datum ponude nije potvrđen']
  ];
  for(const [input,kind,expected] of dateCases){
    context.dateFixture=JSON.stringify(input);
    const info=JSON.parse(run('JSON.stringify(offerDateInfo(JSON.parse(dateFixture)))'));
    assert.equal(info.kind,kind);
    assert.equal(kind==='day'?info.value:info.label,expected);
    const markup=run('offerDateMarkup(JSON.parse(dateFixture))');
    assert(markup.includes('offer-picker-date'));
    if(kind==='unknown')assert(markup.includes('Provera:')&&!markup.includes('<time'));
  }
  const hash='a'.repeat(64);
  context.dateFixture=JSON.stringify({sourceEvidence:{sourceSha256:hash,sourceDateEvidence:{sourceSha256:hash,origin:'explicit document header',date:'2026-08-19'}}});
  assert.equal(run('evidencedOfferDate(JSON.parse(dateFixture))'),'2026-08-19');
  context.dateFixture=JSON.stringify({sourceEvidence:{sourceSha256:hash,sourceDateEvidence:{sourceSha256:'b'.repeat(64),origin:'explicit document header',date:'2026-08-19'}}});
  assert.equal(run('evidencedOfferDate(JSON.parse(dateFixture))'),'');
  const dateCounts={day:0,month:0,year:0,period:0,unknown:0,recoveredExact:0};
  const unknownSources=new Map();
  const esc = value => String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
  const fields = [
    ['Obim sadnice', 'circumference'], ['Visina sadnice', 'height'],
    ['Širina krošnje', 'crownWidth'], ['Veličina busena', 'rootBall'],
    ['Veličina saksije', 'potSize'], ['Način isporuke', 'rootType']
  ];
  let knownParameters = 0;
  let sourceSpecificationsPreservedInData = 0;
  let transplantValuesInMainPanel = 0;
  let additionalParametersInMainPanel = 0;
  let genericDimensionDuplicatesRemoved = 0;
  const normalized = value => String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[‐‑‒–—]/g,'-').replace(/\s+/g,' ').trim().toLowerCase();
  const stem = label => /^(?:visina (?:cistog debla|do krosnje)|clear stem height|stem height)$/.test(normalized(label));
  const present = value => !!normalized(value) && !/^(?:[-–—]+|\/|n\.?\s*a\.?|n\/a|null|undefined|nije\s+(?:naveden[oa]?|poznat[oa]?|dostupan[oa]?)(?:\s+u\s+ponudi)?|nepoznat[oa]?|bez\s+podataka)$/.test(normalized(value));
  function expectedHeight(original) {
    return present(original.height) ? original.height :
      (original.additionalParameters || []).find(p => stem(p.label) && present(p.value))?.value || original.height || '';
  }
  function expectedExtraFields(original) {
    const parts = value => {
      const compact = String(value || '').toLowerCase().replace(/\s+/g, '')
        .replace(/(?<=\d),(?=\d)/g, '.').replace(/[-–—/]/g, '–');
      const result = /^([\d.]+(?:–[\d.]+)?\+?)(cm|mm|m)?$/.exec(compact);
      return result && { range: result[1], unit: result[2] || '' };
    };
    const namedDimensionLabels = new Set(['Dimenzija oblikovane forme',
      'Dimenzije oblikovane forme', 'Dimenzije oblikovane krošnje', 'Obim / visina iz ponude',
      'Dimenzije sadnice iz ponude', 'Visina / prečnik iz ponude', 'Ponuđena veličina (izvorna oznaka)']);
    const typed = [...['circumference', 'crownWidth', 'rootBall'].map(key => original[key]), expectedHeight(original),
      ...(original.additionalParameters || []).filter(parameter => namedDimensionLabels.has(parameter.label))
        .flatMap(parameter => parameter.value.split(/[;·]/))].map(parts).filter(Boolean);
    return (original.additionalParameters || []).flatMap(parameter => {
      if (stem(parameter.label) || !present(parameter.value)) return [];
      if (!['Dimenzija iz ponude', 'Nerazvrstana mera iz ponude'].includes(parameter.label)) return [parameter];
      const originalValues = parameter.value.split(/[;·]/).map(value => value.trim()).filter(Boolean);
      const remaining = originalValues.filter(value => {
        const candidate = parts(value);
        return !candidate || !typed.some(known => known.range === candidate.range &&
          (!known.unit || !candidate.unit || known.unit === candidate.unit));
      });
      genericDimensionDuplicatesRemoved += originalValues.length - remaining.length;
      return remaining.length ? [{ ...parameter, value: remaining.join(' · ') }] : [];
    });
  }
  // Independent regressions from the actual archived offer rows. These cannot
  // pass merely because both JSON and UI contain the same empty field.
  const sourceRegressions = new Map([
    ['record-d291e70b52ac19', {
      source: '100-150 WRB',
      sourceFile: 'Offer for Inquiry Request 2 - Trees for spring 2025 75953.xlsx',
      fields: { 'Visina sadnice': '100–150', 'Način isporuke': 'Busen u žičanoj korpi (WRB)' }
    }],
    ['record-variant-bbe9089a200cd082db', {
      source: 'Acer Norwegian Sunset; Izvorna oznaka: 14-16 Ho 3xv',
      sourceFile: 'special stocklist Demetra.xlsx',
      fields: { 'Tip sadnice': 'Standard', 'Obim sadnice': '14–16', 'Broj presađivanja': '3 (3xv)' }
    }],
    ['record-ae82d0bdf916f9', {
      source: 'Product: Acer Pacific Sunset 16-18 STD RB',
      sourceFile: 'Copy of ARBOR_2026_04_15_CONTAINERSTOCK_SALESBOOK.xlsx',
      fields: { 'Tip sadnice': 'Standard', 'Obim sadnice': '16–18', 'Način isporuke': 'Busen (RB)' }
    }],
    ['record-b7abfc95049a24', {
      source: 'Product: Acer Pacific Sunset MULTISTEM 350-400 C230L',
      sourceFile: 'Copy of ARBOR_2026_04_15_CONTAINERSTOCK_SALESBOOK.xlsx',
      fields: { 'Tip sadnice': 'Multistem', 'Visina sadnice': '350–400', 'Veličina saksije': '230 L' }
    }],
    ['record-f80bf9874479e4', {
      source: 'Carpinus betulus 200-250 MS DRKL',
      sourceFile: 'Carpinus betulus 200-250 MS DRKL.jpg',
      fields: { 'Tip sadnice': 'Multistem', 'Visina sadnice': '200–250', 'Način isporuke': 'Busen u žičanoj korpi (DRKL)' }
    }],
    ['offer-pdf-c08a8d7071192d851a54', {
      source: 'Acer platanoides Cleveland; H 3xv mDb 25-30',
      sourceFile: 'Acer.pdf',
      fields: { 'Tip sadnice': 'Standard', 'Obim sadnice': '25–30',
        'Način isporuke': 'Busen u žičanoj korpi (mDb)', 'Broj presađivanja': '3 (3xv)' }
    }],
    ['record-e74a55a1f76d6a', {
      source: "Acer 'Norwegian Sunset' 20/25",
      sourceFile: 'Acer plat Mauritz Upright 25-30 - 395,00 eur.jpg',
      fields: { 'Obim sadnice': '20–25' }, price: 265
    }],
    ['record-ddf001c975c8e9', {
      source: 'PONUĐENO: Globosa 30-40',
      sourceFile: 'Kopie van Shrubs perrenials.xlsx',
      fields: { 'Ponuđena veličina (izvorna oznaka)': '30–40' }
    }],
    ['record-537f5680ca6acf', {
      source: "Aesculus flava 'Vestita'; 18-20 Cont.",
      sourceFile: 'Copy of cheap trees.xlsx', sourceRow: 4, price: 80.5, currency: 'EUR',
      fields: { 'Obim sadnice': '18–20', 'Visina sadnice': 'Nije navedeno', 'Način isporuke': 'Kontejner (cont)' },
      noGenericDimensions: true
    }],
    ['record-75694722806a8c', {
      source: "Aesculus flava 'Vestita'; 20-25 Cont.",
      sourceFile: 'Copy of cheap trees.xlsx', sourceRow: 5, price: 92, currency: 'EUR',
      fields: { 'Obim sadnice': '20–25', 'Visina sadnice': 'Nije navedeno', 'Način isporuke': 'Kontejner (cont)' },
      noGenericDimensions: true
    }],
    ['record-64fdece00237f3', {
      source: 'Product: Cedrus atlantica Glauca 40-45 500+ STD STEM200 WOODBOX',
      sourceFile: 'Copy of ARBOR_2026_04_15_CONTAINERSTOCK_SALESBOOK.xlsx', sourceRow: 870,
      fields: { 'Obim sadnice': '40–45', 'Visina sadnice': '500+',
        'Način isporuke': 'Drvena kutija (WOODBOX)' },
      requiredNote: 'Podaci se odnose na ovu izvornu varijantu ponude.', noGenericDimensions: true
    }],
    ['record-b933c63839c7f4', {
      source: 'Product: Ginkgo biloba Globus 20-25 150+ STD C130L',
      sourceFile: 'Copy of ARBOR_2026_04_15_CONTAINERSTOCK_SALESBOOK.xlsx', sourceRow: 1507,
      fields: { 'Obim sadnice': '20–25', 'Visina sadnice': 'Nije navedeno', 'Oznaka veličine uz STD': '150+' },
      requiredNote: 'Visina sadnice nije posebno navedena u ponudi.', noGenericDimensions: true
    }],
    ['record-02d49f2a062ef4', {
      source: 'Magnolia kobus 4/5m; PONUĐENO: 20/25 295,00', sourceFile: 'MAURITZ .xlsx', sourceRow: 16,
      fields: { 'Obim sadnice': '20–25', 'Visina sadnice': 'Nije navedeno' }, noGenericDimensions: true
    }],
    ...[
      ['record-archive-c734df3af37d6e', 'Euphorbia palustris 18 cm', 'Echinacea itd.jpg', '18 cm (prečnik saksije)'],
      ['record-archive-6b5cb746a91b1f', 'Euphorbia palustris 9 cm', 'Echinacea itd.jpg', '9 cm (prečnik saksije)'],
      ['record-archive-3b6c3b1fb9bb12', 'Sedum makinoi 15 cm 1.75 L', 'Echinacea itd.jpg', '1.75 L / 15 cm (prečnik saksije)'],
      ['record-archive-52d4f5aa52a4c9', 'Hibiscus Carousel Pink Candy, Ghost and geant red 17 cm, 2 L', 'Hibiscus i vinka.jpg', '2 L / 17 cm (prečnik saksije)'],
      ['record-archive-3a9482be6f954d', 'Hibiscus Caroseul Ghost 5 l 23 cm', 'Hibiscus i vinka.jpg', '5 L / 23 cm (prečnik saksije)']
    ].map(([id, source, sourceFile, potSize]) => [id, { source, sourceFile,
      fields: { 'Veličina saksije': potSize, 'Visina sadnice': 'Nije navedeno', 'Obim sadnice': 'Nije navedeno' },
      noGenericDimensions: true }]),
    ...[
      ['record-archive-894616a11a45f9', "Fagus sylvatica 'Riversii' (= F.s.Purp.Major); Specimen, 5xtr, wrb, 200-300 x 400-500"],
      ['record-archive-99e5462ab003eb', "Gleditsia triacanthos 'Spectrum'; Specimen, 5xtr, wrb, multistem, 200-300 x 400-500"]
    ].map(([id, source]) => [id, { source, sourceFile: 'Quotation No 42418134.pdf',
      fields: { 'Širina krošnje': '200–300', 'Visina sadnice': '400–500',
        'Način isporuke': 'Busen u žičanoj korpi (WRB)' }, noGenericDimensions: true }])
  ]);
  const correctedMeasurementNotes = new Map([
    ['record-02d49f2a062ef4', 'Ponuđeno 20/25 je iz D16; tražena visina 4/5m nije potvrđena za ovu varijantu.'],
    ['record-archive-c734df3af37d6e', 'Doslovna neklasifikovana mera iz izvora: 18 cm.'],
    ['record-archive-6b5cb746a91b1f', 'Doslovna neklasifikovana mera iz izvora: 9 cm.'],
    ['record-archive-3b6c3b1fb9bb12', 'Doslovna neklasifikovana mera iz izvora: 15 cm.'],
    ['record-archive-52d4f5aa52a4c9', 'Neoznačena mera iz izvora: 17 cm.'],
    ['record-archive-3a9482be6f954d', 'Neoznačena mera iz izvora: 23 cm.'],
    ...['record-archive-894616a11a45f9', 'record-archive-99e5462ab003eb'].map(id =>
      [id, 'Dimenzije su sačuvane doslovno iz specifikacije: 200-300 x 400-500; WRB je izvorni kod pakovanja.'])
  ]);
  const noteRegressions = new Map([
    { ids: ['record-02d49f2a062ef4'], absent: /20[–/-]25|4[–/-]5m/,
      retained: ['Ponuđeni obim je iz ćelije D16.', 'Tražena visina iz A16 nije potvrđena za ovu varijantu.'] },
    { ids: ['record-bbdfe7b4807273'], absent: /20[–/-]25/,
      retained: ['Obim je prenet iz H44;', 'ostale tražene mere nisu potvrđene za izmenjenu varijantu.'] },
    { ids: ['record-903dfb59efd3b0'], absent: /20[–/-]30|C2/,
      retained: ['Mera iz kolone Size nema označen tip;', 'nije protumačena kao visina ili obim.',
        'Oznaka kontejnera je doslovno preneta iz ponude.'] },
    { ids: ['record-archive-c734df3af37d6e', 'record-archive-6b5cb746a91b1f',
      'record-archive-3b6c3b1fb9bb12', 'record-archive-52d4f5aa52a4c9', 'record-archive-3a9482be6f954d'],
      absent: /(?:18|9|15|17|23) cm|neklasifikovana mera|Neoznačena mera|Vrsta ove mere nije navedena/,
      retained: ['Tip sadnice nije izričito označen u ovom redu ponude; nije pretpostavljen.'] },
    { ids: ['record-archive-894616a11a45f9', 'record-archive-99e5462ab003eb'], absent: /200[–-]300|400[–-]500|WRB je izvorni kod pakovanja/,
      retained: ['Jedinica dužine nije navedena uz ovu meru u izvoru.'] },
    { ids: ['record-e1e3c0fad230dc', 'record-9c51ac6e174a1e', 'record-5ec2f15aed75ee',
      'record-69109de9535931', 'record-f3be20d5667456', 'record-6e1c9ef02b69af',
      'record-eb3f19f1a35ce1', 'record-d2e9fdf74f476c'], absent: /clt3/,
      retained: ['Mere i oznaka kontejnera preneti su iz odštampanog reda upita.',
        'Ćelija jedinične cene je prazna;', 'Ponuđena raspoloživost ove stavke nije potvrđena.'] },
    { ids: ['record-ddf001c975c8e9'], absent: /30[–/-]40/,
      retained: ['Ponuđena je sorta Globosa; veličina je preneta iz F10;',
        'tražena sorta Silver Globus i veličina 40/60 nisu preneti na ovu alternativu.',
        'Vrsta mere i njena jedinica nisu navedene.'] },
    { ids: ['record-abd2b1321ff2be'],
      retained: ['Fascikla nosi oznaku 30-35, dok naziv same fotografije glasi 25-30HO DRKL; razlika nije prećutno usklađena.'] },
    { ids: ['record-e74a55a1f76d6a'], absent: /20[–/-]25/,
      retained: ['Tip sadnice nije izričito označen u ovom redu ponude; nije pretpostavljen.',
        'Mere su prenete iz tačne ponuđene varijante; jedinica je navedena samo gde postoji u izvoru.'] }
  ].flatMap(regression => regression.ids.map(id => [id, regression])));
  const checkedNoteRegressions = new Set();
  const checkedNoteProvenance = new Set();
  // Check the original, explicit column labels independently from the
  // extractor. An empty JSON field must not be allowed to validate an empty UI.
  let explicitSourceColumnsChecked = 0;
  const normalizedMeasure = value => String(value || '').trim().replace(/\s*[-–—/]\s*/g, '–');
  for (const original of offers.offers.filter(offer => !hiddenStatuses.has(offer.recordStatus))) {
    assert(!original.sourceEvidence?.multipleVariants &&
      (original.sourceEvidence?.sourceSpecifications || []).length <= 1,
      original.id + ': više izvornih varijanti mora biti razdvojeno pre prikaza.');
    for (const [field, label] of [['height', 'Height'], ['circumference', 'Circums\\.']]) {
      const match = new RegExp('(?:^|;\\s*)' + label + ':\\s*([0-9]+(?:[.,][0-9]+)?(?:[-–—/][0-9]+(?:[.,][0-9]+)?)?(?:\\s*(?:cm|mm|m))?)(?=;|$)', 'i')
        .exec(original.specification || '');
      if (!match) continue;
      assert.equal(normalizedMeasure(original[field]), normalizedMeasure(match[1]),
        original.id + ': izričita kolona ' + label + ' mora popuniti polje ' + field + '.');
      explicitSourceColumnsChecked++;
    }
  }
  const odsSHA = '8caa2e41d8d2cb80c9e6d364ce301c11f7c50efe4d7e4a2ebdcae922efd0ac02';
  for (const [row, height] of [[119, '100–150'], [131, '150–200']]) {
    const matches = offers.offers.filter(offer => !hiddenStatuses.has(offer.recordStatus) &&
      offer.plantId === 'plant-9bfd779b012c0c' && offer.nurseryId === 'combinatie-mauritz' &&
      offer.sourceEvidence?.sourceSha256 === odsSHA && offer.sourceEvidence?.row === row);
    assert.equal(matches.length, 1, 'Abies Glauca ODS red ' + row + ': očekuje se tačno jedna odvojena varijanta.');
    assert.equal(matches[0].height, height, 'Abies Glauca: izvorna Height kolona mora biti u visini.');
    assert.equal(matches[0].rootType, 'Busen (RB)', 'Abies Glauca: rb je način isporuke.');
    assert.equal(matches[0].price, null, 'Cena ponuđenog concolor ne pripada traženom Glauca kultivaru.');
  }
  const pickerSlotsByLabel = new Map(), pickerLabelsBySlot = new Map();
  const corePickerSlots = new Map(['Obim','Visina','Tip sadnice','Isporuka','Saksija','Krošnja','Busen','Presađivanja'].map((name,i)=>[name,i+1]));
  const checkedSourceRegressions = new Set();
  function checkPanel(markup, offer) {
    const label = offer.id + ': ';
    const original = originalById.get(offer.id);
    context.offerId=offer.id;
    const picker = markup;
    const positioned = [...picker.matchAll(/data-slot="(\d+)" style="([^"]+)"><small>([^<]+)<\/small><(?:strong|span) class="offer-cell-value">([^<]*)<\/(?:strong|span)>/g)];
    const occupied = new Set();
    for(const [,rawSlot,style,name,value] of positioned){
      const slot=Number(rawSlot),n=slot-1,desktopBand=Math.floor(n/4)+1,mobileBand=Math.floor(n/2)+1;
      assert(slot>0&&!occupied.has(slot),label+'svaki parametar mora imati sopstvenu poziciju.');
      occupied.add(slot);
      assert(present(value),label+'nepostojeći parametar ne sme biti prikazan.');
      if(corePickerSlots.has(name))assert.equal(slot,corePickerSlots.get(name),label+'nepromenljiva pozicija '+name);
      const key=normalized(name);
      if(pickerSlotsByLabel.has(key))assert.equal(slot,pickerSlotsByLabel.get(key),label+'parametar menja poziciju između ponuda.');
      if(pickerLabelsBySlot.has(slot))assert.equal(key,pickerLabelsBySlot.get(slot),label+'drugi parametar zauzima istu poziciju.');
      pickerSlotsByLabel.set(key,slot);pickerLabelsBySlot.set(slot,key);
      assert.equal(style,'--slot-col:'+(n%4+1)+';--slot-band:'+desktopBand+';--slot-row:'+(2*desktopBand-1)+';--slot-mobile-col:'+(n%2+1)+';--slot-mobile-band:'+mobileBand+';--slot-mobile-row:'+(2*mobileBand-1),label+'desktop i mobilne koordinate moraju biti fiksne.');
    }
    assert.equal(positioned.length,(picker.match(/class="offer-picker-measure"/g)||[]).length,label+'svaka prikazana vrednost mora imati poziciju.');
    if (offer.seedlingType==='standard'||offer.seedlingType==='multistem') {
      const typeValue=offer.seedlingType==='standard'?'Standard':'Multistem';
      assert(picker.includes('<small>Tip sadnice</small><strong class="offer-cell-value">'+typeValue+'</strong>'),label+'Tip sadnice mora biti boldovan u padajućem meniju.');
    }
    for (const [name,key] of [['Obim','circumference'],['Visina','height']]) {
      if (present(offer[key])) assert(picker.includes('<small>'+name+'</small><strong class="offer-cell-value">'+esc(offer[key])+'</strong>'),label+name+' mora biti boldovan u padajućem meniju.');
    }
    const longNames = new Map([['Obim','Obim sadnice'],['Visina','Visina sadnice'],['Krošnja','Širina krošnje'],['Busen','Veličina busena'],['Saksija','Veličina saksije'],['Isporuka','Način isporuke'],['Presađivanja','Broj presađivanja']]);
    const entries=positioned.map(([,slot,style,name,value])=>[null,longNames.get(name)||name,value]);
    const extra = expectedExtraFields(original);
    const values = new Map(entries.map(entry => [entry[1], entry[2]]));
    const type = offer.seedlingType === 'standard' ? 'Standard' :
      offer.seedlingType === 'multistem' ? 'Multistem' : '';
    assert.equal(values.get('Tip sadnice'), present(type) ? type : undefined, label + 'pogrešan tip sadnice.');
    assert.equal(offer.height, expectedHeight(original), label + 'visina mora koristiti jedinstveno polje bez gubitka izvorne visine.');
    for (const [name, field] of fields) {
      assert.equal(values.get(name), present(offer[field]) ? esc(offer[field]) : undefined,
        label + name + ' mora prikazati samo stvarnu vrednost.');
      if (present(offer[field])) knownParameters++;
    }
    assert(!entries.some(entry => stem(entry[1]) || !present(entry[2])), label + 'zabranjeno duplirano ili prazno polje.');
    // Raw source evidence is preserved for verification, not printed as a
    // duplicate of the structured fields in the user-facing card.
    assert(!values.has('Specifikacija iz ponude'), label + 'sirova specifikacija ne sme duplirati parametre.');
    if (original.specification) {
      assert.equal(offer.specification, original.specification.trim(),
        label + 'izvorna specifikacija mora ostati sačuvana u podacima.');
      sourceSpecificationsPreservedInData++;
    }
    const rawTransplants = original.traitsEvidence?.transplants;
    const count = original.transplantCount ?? (rawTransplants?.status === 'exact' ? rawTransplants.count : null);
    const codes = [...new Set(original.transplantCodes || rawTransplants?.raw || [])];
    const transplantValue = count !== null && count !== undefined ?
      (codes.length ? String(count) + ' (' + codes.join(', ') + ')' : original.transplantNote || String(count)) :
      original.transplantNote || codes.join(', ');
    assert.equal(values.get('Broj presađivanja'), present(transplantValue) ? esc(transplantValue) : undefined,
      label + 'podatak o presađivanju mora biti u svom polju glavnog panela.');
    if (present(transplantValue)) transplantValuesInMainPanel++;
    assert.deepEqual(entries.map(entry => entry[1]).sort(), [
      ...(present(type) ? ['Tip sadnice'] : []),
      ...fields.filter(([,field]) => present(offer[field])).map(([name]) => name),
      ...(present(transplantValue) ? ['Broj presađivanja'] : []),
      ...extra.map(parameter => esc(parameter.label))
    ].sort(), label + 'meni prikazuje samo stvarne, neduplirane parametre.');
    for (const parameter of extra) {
      assert.equal(values.get(esc(parameter.label)), esc(parameter.value),
        label + parameter.label + ' iz ponude mora biti u glavnom panelu.');
      additionalParametersInMainPanel++;
    }
    const regression = sourceRegressions.get(offer.id);
    if (regression) {
      assert.equal(original.specification, regression.source,
        label + 'regresiona provera mora biti vezana za poznati izvorni red.');
      assert.equal(original.sourceEvidence?.sourceFile, regression.sourceFile,
        label + 'regresioni podatak mora pripadati odgovarajućoj ponudi.');
      if (Object.hasOwn(regression, 'price')) {
        const sourceAmount = original.sourceAmount ?? original.price;
        const update=original.priceEvidence?.folderUpdate;
        if(update){
          assert.equal(update.method,'unchanged-identity-row-and-header',label+'nepoznat postupak provere cene.');
          assert.match(update.sourceSha256||'',/^[a-f0-9]{64}$/,label+'nedostaje otisak novog izvora.');
          assert.match(update.rowSignature||'',/^[a-f0-9]{64}$/,label+'nedostaje potvrda izvornog reda.');
          assert.match(update.headerSignature||'',/^[a-f0-9]{64}$/,label+'nedostaje potvrda zaglavlja.');
          assert.equal(original.priceEvidence.amount,sourceAmount,label+'potvrda i izvorna cena se razlikuju.');
          assert.equal(original.priceRefresh?.originalAmount,regression.price,label+'početna cena mora ostati vezana za arhivski dokaz.');
        }else assert.equal(sourceAmount,regression.price,label+'izvorna cena mora ostati sačuvana pre konverzije.');
        if(original.sourceCurrency==='RSD'){
          assert.equal(original.priceConversion?.status,'converted',label+'nedostaje potvrda konverzije.');
          assert.equal(original.priceConversion.originalAmount,sourceAmount,label+'konverzija mora koristiti izvorni dinarski iznos.');
          assert.equal(original.price,Math.round((sourceAmount/original.priceConversion.rate+Number.EPSILON)*100)/100,label+'neispravan obračun RSD/EUR.');
        }
      }
      if (Object.hasOwn(regression, 'currency')) {
        const confirmedEUR = !regression.currency && original.currencyStatus === 'owner_confirmed' &&
          original.currencyEvidence?.origin === 'catalogue_owner_confirmation' &&
          original.currencyEvidence?.reference === 'docs/currency-confirmation.json';
        const converted=original.sourceCurrency==='RSD'&&original.priceConversion?.status==='converted';
        if(converted)assert.equal(original.sourceCurrency,regression.currency||original.sourceCurrency,
          label+'izvorna valuta pre konverzije mora ostati vezana za dokaz.');
        assert.equal(original.currency, converted||confirmedEUR ? 'EUR' : regression.currency,
          label + 'valuta mora odgovarati izvoru ili izricitoj potvrdi vlasnice kataloga.');
      }
      if (Object.hasOwn(regression, 'sourceRow')) assert.equal(original.sourceEvidence?.row, regression.sourceRow,
        label + 'regresioni podatak mora ostati vezan za tačan red izvora.');
      if (regression.requiredNote) assert.equal(offer.dataAccuracyNote, regression.requiredNote,
        label + 'obavezna napomena mora odgovarati proverenoj varijanti.');
      if (regression.noGenericDimensions) assert(!values.has('Dimenzija iz ponude') && !values.has('Nerazvrstana mera iz ponude'),
        label + 'raspoređena ili isključivo tražena mera ne sme ostati kao dodatna generička dimenzija.');
      for (const [name, expected] of Object.entries(regression.fields)) {
        assert.equal(values.get(name), present(expected) ? esc(expected) : undefined,
          label + 'izvor „' + regression.source + '” zahteva ' + name + ': ' + expected + ' u glavnom panelu.');
      }
      checkedSourceRegressions.add(offer.id);
    }
    // Every active card shows exactly one field at its base: date of source.
    const footer=markup.match(/<time class="offer-picker-date" datetime="([^"]+)">([^<]+)<\/time>/);
    if(offer.sourceDate){
      assert(footer,label+'datum izvora mora ostati vidljiv.');
      assert.equal(footer[1],esc(offer.sourceDate));
      assert.equal(footer[2],esc(new Date(offer.sourceDate).toLocaleDateString('sr-Latn-RS')));
    }else{
      context.dateFixture=JSON.stringify(offer);
      const info=JSON.parse(run('JSON.stringify(offerDateInfo(JSON.parse(dateFixture)))'));
      if(info.kind==='month'||info.kind==='year'){
        assert(footer,label+'poznati period mora biti vidljiv.');
        assert.equal(footer[1],esc(info.value));
        assert.equal(footer[2],esc(info.label));
      }else{
        assert.equal(footer,null,label+'ne sme se prikazati izmišljeni datum.');
        assert(markup.includes(esc(info.label)),label+'period ili status datuma mora biti vidljiv.');
      }
    }
    if(!hiddenStatuses.has(offer.recordStatus)){
      context.dateFixture=JSON.stringify(offer);
      const info=JSON.parse(run('JSON.stringify(offerDateInfo(JSON.parse(dateFixture)))'));
      dateCounts[info.kind]++;
      if(info.kind==='day'&&!original.sourceDate)dateCounts.recoveredExact++;
      if(info.kind==='unknown'){
        const source=original.sourceEvidence?.sourceFile||original.sourceFile||original.source||'(bez identifikovanog priloga)';
        unknownSources.set(source,(unknownSources.get(source)||0)+1);
      }
    }
    const noteRegression=noteRegressions.get(offer.id);
    if(noteRegression) {
      context.offerId=offer.id;
      const normalized=JSON.parse(run('JSON.stringify(visibleDataNotes(state.catalog.offers.find(x=>x.id===offerId)))')).join(' ');
      if(noteRegression.absent) assert(!noteRegression.absent.test(normalized),
        label+'interne napomene ne ponavljaju mere prikazane u panelu.');
      for (const text of noteRegression.retained) assert(normalized.includes(text),
        label+'kontekst izvora mora ostati zabeležen interno: '+text);
      checkedNoteRegressions.add(offer.id);
    }
    if (correctedMeasurementNotes.has(offer.id)) {
      const review = reviewsById.get(offer.id);
      const correction = review?.displayNoteCorrections?.measurementNote;
      assert.equal(correction?.expectedValue, correctedMeasurementNotes.get(offer.id),
        label + 'prethodna napomena mora ostati sačuvana u registru izvora.');
      assert.equal(original.measurementNote || '', correction?.value,
        label + 'prikazana napomena mora odgovarati odobrenoj ispravci iz izvora.');
      assert.equal(review.expected.source.sourceSha256, original.sourceEvidence?.sourceSha256,
        label + 'ispravka napomene mora biti vezana za isti izvorni prilog.');
      checkedNoteProvenance.add(offer.id);
    }
    const pricePanel = markup.match(/<strong class="offer-picker-price">([\s\S]*?)<\/strong>/)?.[1];
    const expectedPrice = offer.price === null || offer.currency !== 'EUR' ? 'Cena nije navedena' :
      new Intl.NumberFormat('sr-Latn-RS',
        { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }).format(offer.price);
    assert.equal(pricePanel, expectedPrice==='Cena nije navedena'?undefined:esc(expectedPrice), label + 'izvorna cena mora biti u cenovnom panelu.');
  }

  for (const plant of data.plants) {
    context.plantId = plant.id;
    run('renderRecord(plantById(plantId));');
    const markup = elements.get('plant-dialog-content').innerHTML;
    const completeMark=html.match(/<span class="brand-mark-control" aria-hidden="true">(<svg[\s\S]*?<\/svg>)<\/span>/)?.[1];
    assert(completeMark&&completeMark.includes('M8 26h16'),'Originalni znak mora imati horizontalnu osnovu.');
    const footerMark='<div class="record-footer-mark" aria-hidden="true"><div class="control-hero-mark" aria-hidden="true">'+completeMark.replace('stroke="#FA593B"','stroke="currentColor"')+'</div></div>';
    assert(markup.endsWith(footerMark),plant.id+': kompletan dekorativni znak mora biti na samom dnu kartice.');
    assert.equal((markup.match(/class="record-footer-mark"/g)||[]).length,1,plant.id+': znak se prikazuje tačno jednom.');
    assert(!markup.includes('class="detail-common"')&&!markup.includes('class="detail-common-text"'),plant.id+': srpski naziv ne sme biti prikazan ispod latinskog naziva.');
    assert(markup.includes('<h2 id="plant-detail-title">' + esc(plant.latinName) + '</h2>'),
      plant.id + ': kartica mora prikazati naziv svoje biljke.');
    // Global consistency: every nursery represented by at least one active
    // record must have a selectable menu, even for its single offer.
    const supplierCount = new Set(active.filter(offer => offer.plantId === plant.id)
      .map(offer => offer.nurseryId)).size;
    const pickerCount = (markup.match(/<details class="supplier-offer-picker"(?:\s|>)/g) || []).length;
    assert(!/Visina čistog debla|Visina do krošnje/i.test(markup), plant.id + ': duplirana visina ne sme biti prikazana.');
    assert.equal(pickerCount, supplierCount,
      plant.id + ': svakoj rasadničkoj ponudi pripada padajući meni.');
    assert(!/class="(?:supplier-group|offer-card|supplier-variants|deduplicated-offer)\b|Kataloški zapisi rasadnika/.test(markup),plant.id+': stari blok ne sme biti renderovan.');
    const cards=[...markup.matchAll(/<article\b[^>]*data-offer-id="([^"]+)"[\s\S]*?<\/article>/g)];
    const expectedIds=JSON.parse(run('JSON.stringify([...new Set(offersFor(plantId).map(o=>o.nurseryId))].flatMap(id=>uniqueDisplayVariants(offersFor(plantId).filter(o=>o.nurseryId===id).sort(compareOfferDimensions)).visible.map(o=>o.id)))'));
    assert.deepEqual(cards.map(c=>c[1]).sort(),expectedIds.sort(),plant.id+': svaka jedinstvena aktivna ponuda mora biti u meniju.');
    for(const card of cards){
      const offer=byId.get(card[1]);
      assert(offer&&offer.plantId===plant.id&&!hiddenStatuses.has(offer.recordStatus));
      assert(!seen.has(offer.id),offer.id+': duplirana ponuda.');
      assert(card[0].includes('data-action="add-to-quote"')&&card[0].includes('data-offer-id="'+offer.id+'"'));
      seen.add(offer.id);checkPanel(card[0],offer);
    }
  }
  // Independently verify records excluded from public display by deduplication or archival status.
  for(const offer of data.offers.filter(o=>!seen.has(o.id))){
    context.offerId=offer.id;
    const markup=run('(()=>{const o=state.catalog.offers.find(x=>x.id===offerId);return offerPickerMarkup(nurseryById(o.nurseryId),[o]);})()');
    checkPanel(markup,offer);
  }
  assert.deepEqual([...checkedSourceRegressions].sort(), [...sourceRegressions.keys()].sort(),
    'Poznati ponudni redovi moraju proći nezavisne provere izvor → glavni panel.');
  assert.deepEqual([...checkedNoteRegressions].sort(), [...noteRegressions.keys()].sort(),
    'Sve poznate napomene moraju proći proveru uklanjanja ponovljenih mera i čuvanja konteksta.');
  assert.deepEqual([...checkedNoteProvenance].sort(), [...correctedMeasurementNotes.keys()].sort(),
    'Izvorni tekst svih ispravljenih napomena mora ostati sačuvan u registru izvora.');
  const originalNotes = data.offers.map(({ id, dataAccuracyNote, measurementNote }) => ({ id, dataAccuracyNote, measurementNote }));
  const notesAfterRendering = JSON.parse(run('JSON.stringify(state.catalog.offers.map(({ id, dataAccuracyNote, measurementNote }) => ({ id, dataAccuracyNote, measurementNote })))'));
  assert.deepEqual(notesAfterRendering, originalNotes, 'Prikaz ne sme menjati izvorne napomene u podacima.');
  console.log('DATE_AUDIT '+JSON.stringify({activeRecords:active.length,...dateCounts,unknownSourceCount:unknownSources.size,largestUnknownSources:[...unknownSources].sort((a,b)=>b[1]-a[1]).slice(0,25)}));
  return { plants: data.plants.length, records: data.offers.length, activePanels: active.length,
    hiddenPanelsChecked: hidden.length, knownParameters, sourceSpecificationsPreservedInData,
    transplantValuesInMainPanel, additionalParametersInMainPanel, genericDimensionDuplicatesRemoved,
    sourceDerivedRegressions: checkedSourceRegressions.size,
    measurementNoteRegressions: checkedNoteRegressions.size,
    reviewedNoteProvenanceChecks: checkedNoteProvenance.size,
    originalNotesPreservedInData: true,
    explicitSourceColumnsChecked,
    fixedPickerParameterSlots: pickerSlotsByLabel.size, visiblePickerOffers:seen.size, legacyCardsRemoved:true, allPresentFieldsInPicker: true, rawSourcePreservedOnlyInData: true, pricesInPricePanel: true };
}
