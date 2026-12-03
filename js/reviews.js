/**
 * HIMVANTA REVIEWS
 * ----------------------------------------------------------------
 * Free review system built on the Firebase Realtime Database the site
 * already uses (Spark / free plan). No extra service, no extra cost.
 *
 *   Data path : itp_data/reviews/{id}
 *   Fields    : name, place, trek, trekId, rating (1-5), title, text,
 *               approved (bool), reply (optional), timestamp
 *
 * New reviews are saved with approved:false and only appear on the site
 * after you approve them in admin.html -> "Reviews" tab.
 *
 * Usage (needs firebase-app + firebase-database already loaded):
 *   <div id="reviewsHome"></div>
 *   HimReviews.mount('#reviewsHome', { mode: 'home' });
 *   HimReviews.mount('#reviewsTrek', { mode: 'trek', trekId: 'abc' });
 */
(function () {
    'use strict';

    const PATH = 'itp_data/reviews';
    const MIN_TEXT = 20;
    const MAX_TEXT = 800;
    const COOLDOWN_MS = 10 * 60 * 1000; // one review per device every 10 minutes
    const LABELS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

    const db = () => firebase.database();

    /* ---------- helpers ---------- */
    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    const stars = (n) => {
        const r = Math.round(Number(n) || 0);
        let out = '<span class="hr-stars" aria-label="' + r + ' out of 5 stars">';
        for (let i = 1; i <= 5; i++) out += '<i class="fas fa-star' + (i > r ? ' off' : '') + '"></i>';
        return out + '</span>';
    };

    const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2)
        .map(w => w.charAt(0).toUpperCase()).join('') || '?';

    const fmtDate = (ts) => {
        if (!ts) return '';
        try { return new Date(ts).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }); }
        catch (e) { return ''; }
    };

    const store = {
        get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
        set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
    };

    function approvedList(val, trekId) {
        if (!val) return [];
        return Object.keys(val)
            .map(id => Object.assign({ id }, val[id]))
            .filter(r => r && r.approved === true && Number(r.rating) >= 1)
            .filter(r => !trekId || r.trekId === trekId)
            .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    }

    function stats(list) {
        const dist = [0, 0, 0, 0, 0, 0];
        let sum = 0;
        list.forEach(r => { const n = Math.min(5, Math.max(1, Math.round(r.rating))); dist[n]++; sum += n; });
        return { count: list.length, avg: list.length ? sum / list.length : 0, dist };
    }

    /* ---------- markup ---------- */
    function summaryHTML(s, ctaLabel) {
        let bars = '';
        for (let n = 5; n >= 1; n--) {
            const pct = s.count ? Math.round(s.dist[n] / s.count * 100) : 0;
            bars += '<div class="hr-bar-row"><span>' + n + '<i class="fas fa-star"></i></span>' +
                '<div class="hr-bar"><span data-w="' + pct + '"></span></div><b>' + s.dist[n] + '</b></div>';
        }
        return '<div class="hr-summary">' +
            '<div class="hr-score"><div class="hr-score-num">' + s.avg.toFixed(1) + '</div>' + stars(s.avg) +
            '<small>Based on ' + s.count + ' review' + (s.count === 1 ? '' : 's') + '</small></div>' +
            '<div class="hr-bars">' + bars + '</div>' +
            '<button type="button" class="hr-btn" data-hr-open><i class="fas fa-pen-nib"></i> ' + ctaLabel + '</button>' +
            '</div>';
    }

    function cardHTML(r, i, showTrek) {
        const long = String(r.text || '').length > 260;
        const place = r.place ? esc(r.place) : 'Trekker';
        return '<article class="hr-card" style="animation-delay:' + Math.min(i, 6) * 70 + 'ms">' +
            '<div class="hr-card-top">' + stars(r.rating) + '<span class="hr-date">' + fmtDate(r.timestamp) + '</span></div>' +
            (r.title ? '<h4>' + esc(r.title) + '</h4>' : '') +
            '<p class="hr-text' + (long ? ' clamp' : '') + '">' + esc(r.text) + '</p>' +
            (long ? '<button type="button" class="hr-more" data-hr-more>Read more</button>' : '') +
            (r.reply ? '<div class="hr-reply"><b>Reply from Himvanta</b>' + esc(r.reply) + '</div>' : '') +
            (showTrek && r.trek ? (r.trekId
                ? '<a class="hr-trek-chip" href="itinerary.html?id=' + encodeURIComponent(r.trekId) + '"><i class="fas fa-mountain"></i> ' + esc(r.trek) + '</a>'
                : '<span class="hr-trek-chip"><i class="fas fa-mountain"></i> ' + esc(r.trek) + '</span>') : '') +
            '<div class="hr-author"><div class="hr-avatar">' + esc(initials(r.name)) + '</div>' +
            '<div><strong>' + esc(r.name) + '</strong><span>' + place + '</span></div></div>' +
            '</article>';
    }

    function animateBars(root) {
        requestAnimationFrame(() => setTimeout(() => {
            root.querySelectorAll('.hr-bar span[data-w]').forEach(b => { b.style.width = b.dataset.w + '%'; });
        }, 60));
    }

    /* ---------- modal (one per page) ---------- */
    let modal = null;
    let modalCtx = {};
    let toursCache = null;

    function buildModal() {
        if (modal) return modal;
        modal = document.createElement('div');
        modal.className = 'hr-modal hr-wrap';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'hrTitle');
        modal.innerHTML =
            '<div class="hr-dialog">' +
            '<button type="button" class="hr-close" data-hr-close aria-label="Close"><i class="fas fa-times"></i></button>' +
            '<form id="hrForm" novalidate>' +
            '<div class="hr-kicker">Share your trail story</div>' +
            '<h3 id="hrTitle">Write a review</h3>' +
            '<p class="hr-sub" id="hrSub">Your words help fellow trekkers choose their next Himalayan journey.</p>' +
            '<div class="hr-error" id="hrErr" role="alert"></div>' +
            '<div class="hr-pick"><div class="hr-pick-stars" id="hrStars" role="radiogroup" aria-label="Your rating">' +
            [1, 2, 3, 4, 5].map(n => '<button type="button" role="radio" aria-checked="false" aria-label="' + n + ' star' + (n > 1 ? 's' : '') + '" data-v="' + n + '"><i class="fas fa-star"></i></button>').join('') +
            '</div><span class="hr-pick-label" id="hrPickLabel">Tap to rate</span></div>' +
            '<div class="hr-row">' +
            '<div class="hr-field"><label for="hrName">Your name</label><input id="hrName" maxlength="40" autocomplete="name" required></div>' +
            '<div class="hr-field"><label for="hrPlace">City <em>(optional)</em></label><input id="hrPlace" maxlength="40" autocomplete="address-level2" placeholder="e.g. Delhi"></div>' +
            '</div>' +
            '<div class="hr-field" id="hrTrekField"><label for="hrTrek">Which trek did you do?</label><select id="hrTrek"><option value="">General experience</option></select></div>' +
            '<div class="hr-field"><label for="hrHead">Headline <em>(optional)</em></label><input id="hrHead" maxlength="70" placeholder="Sum it up in a few words"></div>' +
            '<div class="hr-field"><label for="hrText">Your review</label><textarea id="hrText" maxlength="' + MAX_TEXT + '" placeholder="What made the journey memorable? The guides, the route, the views…" required></textarea><span class="hr-count" id="hrCount">0 / ' + MAX_TEXT + '</span></div>' +
            '<input class="hr-hp" id="hrWeb" tabindex="-1" autocomplete="off" aria-hidden="true" placeholder="Leave empty">' +
            '<button type="submit" class="hr-btn" id="hrSubmit"><i class="fas fa-paper-plane"></i> Submit review</button>' +
            '<p class="hr-note">Reviews are checked by our team before they appear — usually within a day.</p>' +
            '</form>' +
            '<div class="hr-done" id="hrDone" hidden><div class="hr-done-icon"><i class="fas fa-mountain-sun"></i></div>' +
            '<div class="hr-kicker">Thank you</div><h3>Your review is on its way!</h3>' +
            '<p>We\'ll publish it after a quick check. Hope to see you on the trail again.</p>' +
            '<button type="button" class="hr-btn" data-hr-close>Back to the site</button></div>' +
            '</div>';
        document.body.appendChild(modal);

        const form = modal.querySelector('#hrForm');
        const starBtns = [...modal.querySelectorAll('#hrStars button')];
        const label = modal.querySelector('#hrPickLabel');
        const text = modal.querySelector('#hrText');
        const count = modal.querySelector('#hrCount');
        let rating = 0;

        const paint = (v) => starBtns.forEach(b => b.classList.toggle('on', Number(b.dataset.v) <= v));
        starBtns.forEach(b => {
            b.addEventListener('mouseenter', () => { paint(Number(b.dataset.v)); label.textContent = LABELS[b.dataset.v]; });
            b.addEventListener('click', () => {
                rating = Number(b.dataset.v);
                starBtns.forEach(x => x.setAttribute('aria-checked', String(Number(x.dataset.v) === rating)));
                paint(rating); label.textContent = LABELS[rating];
            });
        });
        modal.querySelector('#hrStars').addEventListener('mouseleave', () => { paint(rating); label.textContent = rating ? LABELS[rating] : 'Tap to rate'; });

        text.addEventListener('input', () => { count.textContent = text.value.length + ' / ' + MAX_TEXT; });

        modal.addEventListener('click', (e) => {
            if (e.target === modal || e.target.closest('[data-hr-close]')) closeModal();
        });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && modal.classList.contains('open')) closeModal(); });

        modal._reset = () => {
            form.reset(); rating = 0; paint(0); label.textContent = 'Tap to rate';
            starBtns.forEach(x => x.setAttribute('aria-checked', 'false'));
            count.textContent = '0 / ' + MAX_TEXT;
            showErr('');
            form.hidden = false; modal.querySelector('#hrDone').hidden = true;
        };

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const name = modal.querySelector('#hrName').value.trim();
            const place = modal.querySelector('#hrPlace').value.trim();
            const head = modal.querySelector('#hrHead').value.trim();
            const body = text.value.trim();
            const trekSel = modal.querySelector('#hrTrek');

            if (modal.querySelector('#hrWeb').value) return; // bot filled the honeypot
            if (!rating) return showErr('Please choose a star rating.');
            if (name.length < 2) return showErr('Please enter your name.');
            if (body.length < MIN_TEXT) return showErr('Please write at least ' + MIN_TEXT + ' characters about your experience.');
            if (/https?:\/\/|www\./i.test(body + head)) return showErr('Please remove links from your review.');
            const last = Number(store.get('hr_last') || 0);
            if (Date.now() - last < COOLDOWN_MS) return showErr('Thanks! You recently submitted a review — please try again in a few minutes.');

            let trekId = modalCtx.trekId || '';
            let trek = modalCtx.trekTitle || '';
            if (!modalCtx.trekId && trekSel.value) {
                trekId = trekSel.value;
                trek = trekSel.options[trekSel.selectedIndex].text;
            }

            const btn = modal.querySelector('#hrSubmit');
            btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sending…';
            try {
                await db().ref(PATH).push({
                    name: name.slice(0, 40), place: place.slice(0, 40),
                    title: head.slice(0, 70), text: body.slice(0, MAX_TEXT),
                    rating, trek: trek.slice(0, 80), trekId,
                    approved: false, reply: '',
                    page: location.pathname.split('/').pop() || 'index.html',
                    timestamp: firebase.database.ServerValue.TIMESTAMP
                });
                store.set('hr_last', String(Date.now()));
                form.hidden = true; modal.querySelector('#hrDone').hidden = false;
            } catch (err) {
                console.error('Review submit failed', err);
                showErr('Could not send your review right now. Please check your connection and try again.');
            } finally {
                btn.disabled = false; btn.innerHTML = '<i class="fas fa-paper-plane"></i> Submit review';
            }
        });

        function showErr(msg) {
            const el = modal.querySelector('#hrErr');
            el.textContent = msg; el.classList.toggle('show', !!msg);
            if (msg) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
        return modal;
    }

    function loadTours(select) {
        const fill = (tours) => {
            if (select.options.length > 1) return;
            Object.keys(tours || {}).forEach(id => {
                const t = tours[id];
                if (!t || !t.title) return;
                const o = document.createElement('option');
                o.value = id; o.textContent = t.title;
                select.appendChild(o);
            });
        };
        if (toursCache) return fill(toursCache);
        db().ref('itp_data/tours').once('value').then(s => { toursCache = s.val() || {}; fill(toursCache); }).catch(() => {});
    }

    let lastFocus = null;
    function openModal(ctx) {
        buildModal();
        modalCtx = ctx || {};
        modal._reset();
        const trekField = modal.querySelector('#hrTrekField');
        const sub = modal.querySelector('#hrSub');
        if (modalCtx.trekId) {
            trekField.style.display = 'none';
            sub.textContent = modalCtx.trekTitle ? 'How was your ' + modalCtx.trekTitle + ' experience?' : 'How was your trek with us?';
        } else {
            trekField.style.display = '';
            sub.textContent = 'Your words help fellow trekkers choose their next Himalayan journey.';
            loadTours(modal.querySelector('#hrTrek'));
        }
        lastFocus = document.activeElement;
        modal.classList.add('open');
        document.body.style.overflow = 'hidden';
        setTimeout(() => { const f = modal.querySelector('#hrStars button'); if (f) f.focus(); }, 250);
    }

    function closeModal() {
        if (!modal) return;
        modal.classList.remove('open');
        document.body.style.overflow = '';
        if (lastFocus && lastFocus.focus) lastFocus.focus();
    }

    /* ---------- mount ---------- */
    function mount(target, opts) {
        const root = typeof target === 'string' ? document.querySelector(target) : target;
        if (!root || typeof firebase === 'undefined') return;
        opts = opts || {};
        const mode = opts.mode || 'home';
        const ctx = { trekId: opts.trekId || '', trekTitle: opts.trekTitle || '' };
        root.classList.add('hr-wrap');

        if (mode === 'trek' && ctx.trekId && !ctx.trekTitle) {
            db().ref('itp_data/tours/' + ctx.trekId + '/title').once('value')
                .then(s => { ctx.trekTitle = s.val() || ''; }).catch(() => {});
        }

        root.addEventListener('click', (e) => {
            if (e.target.closest('[data-hr-open]')) { openModal(ctx); return; }
            const more = e.target.closest('[data-hr-more]');
            if (more) {
                const p = more.previousElementSibling;
                const open = p.classList.toggle('clamp');
                more.textContent = open ? 'Read more' : 'Show less';
                return;
            }
            const nav = e.target.closest('[data-hr-nav]');
            if (nav) {
                const track = root.querySelector('.hr-track');
                const card = track && track.querySelector('.hr-card');
                const step = card ? card.getBoundingClientRect().width + 22 : 320;
                track.scrollBy({ left: Number(nav.dataset.hrNav) * step, behavior: 'smooth' });
            }
            const all = e.target.closest('[data-hr-all]');
            if (all) { root._showAll = true; render(root._last || []); }
        });

        const fallback = mode === 'home' ? root.innerHTML : '';

        function render(list) {
            root._last = list;
            const s = stats(list);
            if (!list.length) {
                if (mode === 'home' && fallback.trim()) {
                    root.innerHTML = fallback +
                        '<div class="hr-foot"><button type="button" class="hr-btn" data-hr-open><i class="fas fa-pen-nib"></i> Share your experience</button></div>';
                } else {
                    root.innerHTML = '<div class="hr-empty"><i class="fas fa-mountain-sun"></i>' +
                        '<strong>No reviews yet</strong><p>' + (mode === 'trek' ? 'Done this trek with us? Be the first to share how it went.' : 'Be the first to share your Himalayan story.') + '</p>' +
                        '<button type="button" class="hr-btn" data-hr-open><i class="fas fa-pen-nib"></i> Write the first review</button></div>';
                }
                return;
            }

            if (mode === 'home') {
                const shown = list.slice(0, 12);
                root.innerHTML = summaryHTML(s, 'Write a review') +
                    (shown.length > 3 ? '<div class="hr-head"><span></span><div class="slide-controls">' +
                        '<button class="slide-nav" type="button" data-hr-nav="-1" aria-label="Previous reviews"><i class="fas fa-arrow-left"></i></button>' +
                        '<button class="slide-nav" type="button" data-hr-nav="1" aria-label="Next reviews"><i class="fas fa-arrow-right"></i></button>' +
                        '</div></div>' : '') +
                    '<div class="hr-track">' + shown.map((r, i) => cardHTML(r, i, true)).join('') + '</div>';
            } else {
                const limit = root._showAll ? list.length : 4;
                root.innerHTML = '<div class="hr-trek-summary">' + summaryHTML(s, 'Review this trek') + '</div>' +
                    '<div class="hr-list">' + list.slice(0, limit).map((r, i) => cardHTML(r, i, false)).join('') + '</div>' +
                    (list.length > limit ? '<div class="hr-foot"><button type="button" class="hr-btn hr-btn-ghost" data-hr-all>Show all ' + list.length + ' reviews</button></div>' : '');
            }
            animateBars(root);
        }

        db().ref(PATH).on('value',
            (snap) => render(approvedList(snap.val(), mode === 'trek' ? ctx.trekId : '')),
            (err) => { console.error('Reviews load failed', err); render([]); });
    }

    /* Average rating for any trek — handy for cards: HimReviews.ratingFor(id).then(...) */
    function ratingFor(trekId) {
        return db().ref(PATH).once('value').then(s => stats(approvedList(s.val(), trekId)));
    }

    window.HimReviews = { mount, open: openModal, ratingFor, stars };
})();
