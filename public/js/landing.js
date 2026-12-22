// Басты беттің мәтіндері мен фотоларын әкімші панелінде өзгертілген мәндермен ауыстыру
(function () {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  fetch('/api/landing').then((r) => r.json()).then((v) => {
    document.querySelectorAll('[data-e]').forEach((el) => {
      const k = el.dataset.e;
      const val = v[k];
      if (k === 'whatsapp') {
        const digits = String(val || '').replace(/\D/g, '');
        if (!digits) return;
        const a = el.tagName === 'A' ? el : el.querySelector('a');
        a.href = 'https://wa.me/' + digits;
        el.hidden = false;
        return;
      }
      if (val == null || val === '') return;
      if (k === 'instagram') {
        const h = String(val).replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/\/.*$/, '');
        el.href = 'https://instagram.com/' + h;
        el.textContent = '@' + h;
      } else if (el.tagName === 'IMG') {
        el.src = val;
      } else {
        el.innerHTML = esc(val).replace(/\n/g, '<br>');
      }
    });
  }).catch(() => {});
})();
