const $ = selector => document.querySelector(selector);
const menu = $('.menu');
const nav = $('#nav');
function showMenu(open) {
  menu.setAttribute('aria-expanded', String(open));
  menu.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  nav.classList.toggle('show', open);
}
menu.addEventListener('click', () => {
  const opening = !nav.classList.contains('show');
  showMenu(opening);
  if (opening) nav.querySelector('a').focus();
});
document.addEventListener('click', event => {
  if (!menu.contains(event.target)) showMenu(false);
});
document.addEventListener('focusin', event => {
  if (!event.target.closest('header')) showMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && nav.classList.contains('show')) {
    showMenu(false);
    menu.focus();
  }
});
window.matchMedia('(max-width:900px)').addEventListener('change', () => showMenu(false));

const audio = $('#audio'), button = $('#toggleAudio'), seek = $('#seek');
const duration = $('#time'), cinema = $('#cinema'), video = $('video');
const updateTrack = () => {
  const len = audio.duration || 12.95;
  const at = audio.currentTime;
  seek.max = len;
  seek.value = at;
  seek.setAttribute('aria-valuetext', Math.floor(at)+' seconds of 13 seconds');
  $('.wave').style.setProperty('--elapsed', 100*at/len + '%');
  duration.textContent = '0:' + String(Math.ceil(Math.max(0,len-at))).padStart(2,'0');
};
function reflectAudio() {
  const action = audio.paused ? 'Play' : 'Pause';
  button.setAttribute('aria-label', action + ' OG Crack Track guitar preview');
  button.querySelector('use').setAttribute('href', audio.paused ? '#play' : '#pause');
}
button.addEventListener('click', async () => {
  if (!audio.paused) return audio.pause();
  video.pause();
  try { await audio.play(); } catch { window.location.href = audio.src; }
});
seek.addEventListener('input', () => {
  audio.currentTime = Number(seek.value);
  updateTrack();
});
for (const name of ['play','pause']) audio.addEventListener(name, reflectAudio);
for (const name of ['timeupdate','loadedmetadata','seeked']) audio.addEventListener(name,updateTrack);
audio.addEventListener('ended',() => {
  audio.currentTime = 0;
  updateTrack();
  reflectAudio();
});
$('#trailer').addEventListener('click',event => {
  if (!cinema.showModal || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  audio.pause();
  cinema.showModal();
  video.play().catch(() => { /* Native controls remain available if autoplay is blocked. */ });
});
$('#dismiss').addEventListener('click', () => cinema.close());
cinema.addEventListener('click', e => { if(e.target === cinema) cinema.close(); });
cinema.addEventListener('close', () => {
  video.pause();
  $('#trailer').focus({preventScroll:true});
});

// "Full warning" links open the disclaimer in the footer.
function openWarning() {
  if (location.hash === '#full-warning') { const box = $('#full-warning'); box.open = true; box.scrollIntoView(); }
}
window.addEventListener('hashchange', openWarning);
document.querySelectorAll('a[href="#full-warning"]').forEach(a => a.addEventListener('click', () => { $('#full-warning').open = true; }));
openWarning();
