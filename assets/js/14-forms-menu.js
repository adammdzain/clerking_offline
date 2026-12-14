function toggleFormsMenu(e){e.stopPropagation();var b=this,m=b.closest('.forms-menu'),o=m.classList.toggle('open');b.setAttribute('aria-expanded',o);if(o)fitFormsMenu(m);document.querySelectorAll('.forms-menu.open').forEach(function(x){if(x!==m){x.classList.remove('open');var xb=x.querySelector('.forms-menu-btn');if(xb)xb.setAttribute('aria-expanded','false');}});}
document.addEventListener('click',function(e){document.querySelectorAll('.forms-menu.open').forEach(function(m){if(!m.contains(e.target)){m.classList.remove('open');m.querySelector('.forms-menu-btn').setAttribute('aria-expanded','false');}else if(e.target.closest('.forms-menu-list button, .forms-menu-list a')){m.classList.remove('open');m.querySelector('.forms-menu-btn').setAttribute('aria-expanded','false');}});});
document.addEventListener('keydown',function(e){if(e.key==='Escape'){document.querySelectorAll('.forms-menu.open').forEach(function(m){m.classList.remove('open');m.querySelector('.forms-menu-btn').setAttribute('aria-expanded','false');});}});

// The list opens leftward from its button (right: 0). When the header wraps on a phone the
// button sits near the left edge, so shift the list back inside the screen.
function fitFormsMenu(menu) {
  const list = menu.querySelector('.forms-menu-list');
  if (!list) return;
  list.style.left = ''; list.style.right = '';
  const r = list.getBoundingClientRect(), W = document.documentElement.clientWidth;
  const left = Math.max(8, Math.min(r.left, W - 8 - r.width));
  if (left !== r.left) { list.style.right = 'auto'; list.style.left = (left - menu.getBoundingClientRect().left) + 'px'; }
}

// ED forms: blank PDFs, printed as they are (no form filler).
function openEdFormsModal() { const m = document.getElementById('edFormsModal'); m.classList.add('active'); openModalA11y(m); }
function closeEdFormsModal() { const m = document.getElementById('edFormsModal'); m.classList.remove('active'); closeModalA11y(m); }
async function printEdForm(path, filename) {
  try { await printPdfFile(await loadPdfTemplateBytes(path), filename); }
  catch (e) { console.error(e); showToast('Print error: ' + e.message, 5000); }
}
