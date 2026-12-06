"""Independent reference photographs; no supplier or price changes."""
import re
import json
import unicodedata
from html import unescape
from urllib.parse import urlencode, quote

COMMONS = 'commons.wikimedia.org'
UPLOAD = 'upload.wikimedia.org'
INAT = 'api.inaturalist.org'
INAT_IMAGE_HOSTS = ['static.inaturalist.org', 'inaturalist-open-data.s3.amazonaws.com']
CC0 = 'https://creativecommons.org/publicdomain/zero/1.0/'

def policies():
    return {
        'open-commons': {'external': True, 'provider': 'open_commons', 'pageHosts': [COMMONS],
            'imageHosts': [UPLOAD], 'imagePathPrefixes': {UPLOAD: ['/wikipedia/commons/']}},
        'open-inaturalist': {'external': True, 'provider': 'open_inaturalist', 'pageHosts': ['www.inaturalist.org'],
            'imageHosts': INAT_IMAGE_HOSTS, 'imagePathPrefixes': {h: ['/photos/'] for h in INAT_IMAGE_HOSTS}}
    }

def identity_matches(value, name):
    def tokens(s):
        s = unicodedata.normalize('NFKC', str(s or '')).casefold().replace('×',' x ')
        return re.findall(r'[^\W_]+', s)
    expected = tokens(name)
    return len(expected) >= 2 and tokens(value) == expected

def plain(value):
    return unescape(re.sub(r'<[^>]+>', ' ', str(value or ''))).strip()

def load(session, host, path, params):
    url = 'https://' + host + path + '?' + urlencode(params)
    response = session.get(url, hosts=[host], max_bytes=3_000_000, timeout=15, kind='api')
    return json.loads(response.body)

def commons_candidates(name, canonical, session):
    data = load(session, COMMONS, '/w/api.php', {
        'action': 'query', 'generator': 'search', 'gsrnamespace': 6, 'gsrlimit': 24,
        'gsrsearch': '"' + name.replace('"', '') + '" filetype:bitmap',
        'prop': 'imageinfo', 'iiprop': 'url|size|mime|extmetadata',
        'iiextmetadatafilter': 'LicenseShortName|LicenseUrl|AttributionRequired|ImageDescription|Artist|ObjectName',
        'iiurlwidth': 1200, 'format': 'json', 'formatversion': 2})
    for page in data.get('query', {}).get('pages', []):
        info = (page.get('imageinfo') or [{}])[0]
        meta = info.get('extmetadata', {})
        def val(key): return plain(meta.get(key, {}).get('value', ''))
        if val('LicenseShortName').casefold() not in ('cc0', 'cc0 1.0') or val('AttributionRequired').casefold() not in ('false', '0'):
            continue
        if val('LicenseUrl').replace('http://', 'https://').rstrip('/') != CC0.rstrip('/'):
            continue
        if info.get('mime') not in ('image/jpeg', 'image/png', 'image/webp') or min(info.get('width', 0), info.get('height', 0)) < 256:
            continue
        title = page.get('title', '')
        stem = re.sub(r'\.[A-Za-z0-9]+$', '', title.removeprefix('File:')).replace('_', ' ')
        if re.search(r'\b(?:herbarium|specimen|illustration|drawing|map|logo|seed packet|distribution)\b', stem, re.I):
            continue
        labels = [stem, re.sub(r'\s*\(?\d+\)?$', '', stem).strip(), val('ObjectName'), val('ImageDescription')]
        evidence = next((label for label in labels if identity_matches(label, name)), None)
        if not evidence: continue
        yield {'provider': 'open_commons', 'nurseryId': 'open-commons',
            'sourceUrl': 'https://' + COMMONS + '/wiki/' + quote(title.replace(' ', '_'), safe=':'),
            'imageUrl': info.get('thumburl') or info.get('url'),
            'imageHosts': [UPLOAD], 'imagePathPrefixes': {UPLOAD: ['/wikipedia/commons/']},
            'matchedName': name, 'license': 'CC0-1.0', 'licenseUrl': CC0,
            'attributionRequired': False, 'creator': val('Artist'),
            'identityEvidence': {'method': 'commons_exact_file_metadata', 'name': evidence, 'canonicalName': canonical}}

def inat_candidates(name, canonical, session):
    # Observation identifications are species-level: never use for cultivars.
    if not re.fullmatch(r'[A-Z][a-z]+ [a-z][a-z-]+', name): return
    taxa = load(session, INAT, '/v1/taxa', {'q': name, 'rank': 'species', 'is_active': 'true', 'per_page': 10})
    exact = [t for t in taxa.get('results', []) if t.get('name') == name and t.get('rank') == 'species' and t.get('iconic_taxon_name') == 'Plantae']
    if len(exact) != 1: return
    taxon_id = exact[0]['id']
    obs = load(session, INAT, '/v1/observations', {'taxon_id': taxon_id, 'quality_grade': 'research',
        'photo_license': 'cc0', 'photos': 'true', 'per_page': 24, 'order_by': 'votes'})
    for row in obs.get('results', []):
        if row.get('quality_grade') != 'research' or (row.get('taxon') or {}).get('id') != taxon_id or (row.get('taxon') or {}).get('name') != name:
            continue
        for photo in row.get('photos', []):
            if photo.get('license_code') != 'cc0' or not isinstance(photo.get('url'), str): continue
            image = re.sub(r'/square\.', '/large.', photo['url'])
            yield {'provider': 'open_inaturalist', 'nurseryId': 'open-inaturalist',
                'sourceUrl': 'https://www.inaturalist.org/observations/' + str(row['id']),
                'imageUrl': image, 'imageHosts': INAT_IMAGE_HOSTS,
                'imagePathPrefixes': {h: ['/photos/'] for h in INAT_IMAGE_HOSTS},
                'matchedName': name, 'license': 'CC0-1.0', 'licenseUrl': CC0,
                'attributionRequired': False, 'creator': photo.get('attribution', ''),
                'identityEvidence': {'method': 'inaturalist_research_exact_species', 'name': name,
                    'taxonId': taxon_id, 'canonicalName': canonical}}

def candidates(provider, name, canonical, session):
    if provider == 'open-commons':
        yield from commons_candidates(name, canonical, session)
    elif provider == 'open-inaturalist':
        yield from inat_candidates(name, canonical, session)
