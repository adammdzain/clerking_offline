function toggleFormsMenu(e){e.stopPropagation();var b=this,m=b.closest('.forms-menu'),o=m.classList.toggle('open');b.setAttribute('aria-expanded',o);document.querySelectorAll('.forms-menu.open').forEach(function(x){if(x!==m){x.classList.remove('open');var xb=x.querySelector('.forms-menu-btn');if(xb)xb.setAttribute('aria-expanded','false');}});}
document.addEventListener('click',function(e){document.querySelectorAll('.forms-menu.open').forEach(function(m){if(!m.contains(e.target)){m.classList.remove('open');m.querySelector('.forms-menu-btn').setAttribute('aria-expanded','false');}else if(e.target.closest('.forms-menu-list button')){m.classList.remove('open');m.querySelector('.forms-menu-btn').setAttribute('aria-expanded','false');}});});
document.addEventListener('keydown',function(e){if(e.key==='Escape'){document.querySelectorAll('.forms-menu.open').forEach(function(m){m.classList.remove('open');m.querySelector('.forms-menu-btn').setAttribute('aria-expanded','false');});}});

// ED forms: blank PDFs, printed as they are (no form filler).
function openEdFormsModal() { const m = document.getElementById('edFormsModal'); m.classList.add('active'); openModalA11y(m); }
function closeEdFormsModal() { const m = document.getElementById('edFormsModal'); m.classList.remove('active'); closeModalA11y(m); }
async function printEdForm(path, filename) {
  try { await printPdfFile(await loadPdfTemplateBytes(path), filename); }
  catch (e) { console.error(e); showToast('Print error: ' + e.message, 5000); }
}
