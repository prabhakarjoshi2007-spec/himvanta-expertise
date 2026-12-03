/**
 * Standard / Deluxe + Altitude helpers (shared by index, packages, itinerary, gallery)
 *
 * - Altitude comes from trek.altitude (set in Admin). If it is empty, we fall back to the lookup
 *   table below (matched by words in the title) so existing treks show heights right away.
 * - Deluxe price comes from trek.deluxePrice (set in Admin). If empty, it falls back to
 *   Standard price x ITP_DELUXE_MULTIPLIER (rounded to nearest Rs 500).
 */
const ITP_DELUXE_MULTIPLIER = 1.4;

const ITP_ALTITUDES = [
    ['hemkund', '4,329m'],
    ['valley of flowers', '3,505m'],
    ['tungnath', '3,690m'],
    ['kuari', '3,650m'],
    ['ruari', '3,650m'],
    ['madmaheshwar', '3,289m'],
    ['madhyamaheswar', '3,289m'],
    ['madhyamaheshwar', '3,289m'],
    ['badrinath', '3,133m'],
    ['kedarnath', '3,583m'],
    ['chardham', '3,583m'],
    ['char dham', '3,583m'],
    ['do dham', '3,583m'],
    ['niti', '3,600m']
];

function itpAltitude(item) {
    if (!item) return '';
    if (item.altitude && String(item.altitude).trim()) {
        const a = String(item.altitude).trim();
        return /m$|ft$/i.test(a) ? a : a + 'm';
    }
    const t = String(item.title || '').toLowerCase();
    const hit = ITP_ALTITUDES.find(([k]) => t.includes(k));
    return hit ? hit[1] : '';
}

function itpNum(v) { return Number(String(v || 0).replace(/[^0-9]/g, '')) || 0; }
function itpINR(n) { return '₹' + Number(n).toLocaleString('en-IN'); }

function itpPrices(trek) {
    const standard = itpNum(trek.price);
    let deluxe = itpNum(trek.deluxePrice);
    if (!deluxe) deluxe = Math.round(standard * ITP_DELUXE_MULTIPLIER / 500) * 500;
    return { standard, deluxe };
}

function itpTierToggle() {
    return `<div class="tier-toggle" role="tablist" aria-label="Package type">
        <button type="button" class="tier-btn active" data-tier="Standard" role="tab" aria-selected="true">Standard</button>
        <button type="button" class="tier-btn" data-tier="Deluxe" role="tab" aria-selected="false">Deluxe</button>
    </div>`;
}

function itpAltChip(item) {
    const a = itpAltitude(item);
    return a ? `<span class="alt-chip"><i class="fas fa-mountain"></i> ${a}</span>` : '';
}

/* One click handler for every toggle on every page.
   A toggle lives inside an element with data-standard / data-deluxe attributes. */
document.addEventListener('click', (e) => {
    const btn = e.target.closest('.tier-btn');
    if (!btn) return;
    const scope = btn.closest('[data-standard]');
    if (!scope) return;
    const tier = btn.dataset.tier;
    scope.querySelectorAll('.tier-btn').forEach(b => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-selected', b === btn);
    });
    scope.dataset.tier = tier;
    const price = tier === 'Deluxe' ? scope.dataset.deluxe : scope.dataset.standard;
    scope.querySelectorAll('.tier-price').forEach(el => { el.textContent = itpINR(price); });
    scope.querySelectorAll('a[data-tier-link]').forEach(a => {
        const url = new URL(a.getAttribute('href'), location.href);
        url.searchParams.set('tier', tier);
        a.setAttribute('href', url.pathname.split('/').pop() + url.search);
    });
    if (typeof window.itpOnTierChange === 'function') window.itpOnTierChange(tier, Number(price));
});
