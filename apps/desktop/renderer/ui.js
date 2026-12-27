export const $ = (id) => document.getElementById(id);
export const show = (view) => { for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== view; };
export const text = (id, value) => { $(id).textContent = value; };
export const formatCode = (code) => String(code).replace(/(\d{3})(?=\d)/g, '$1 ');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const clock = (ms) => { const s = Math.floor(ms / 1000); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60; return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(r).padStart(2, '0')}`; };
