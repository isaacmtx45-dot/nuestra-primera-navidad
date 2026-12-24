/* Nuestra primera Navidad — «La cena para dos».
   Los textos viajan cifrados en datos/h.bin (PBKDF2-SHA256 310 000 + AES-256-GCM:
   16 bytes de sal, 12 de iv y el resto cifrado). Se cifran con herramientas/cifrar.py.
   ?dev lee privado/textos.json sin cifrar (solo existe en el PC) y acepta ?ahora=ISO
   para probar la cuenta regresiva; sin ?dev ninguna de las dos cosas hace nada. */
'use strict';
(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const params = new URLSearchParams(location.search);
  const DEV = params.has('dev');
  const LS_CLAVE = 'npn-clave';
  const LS_ESTADO = 'npn-estado';
  const REQUISITOS_BRINDIS = ['plato', 'caja', 'velas', 'p24'];

  // Cada archivo de datos se pide con el hash de su contenido (lo pone herramientas/versionar.py): al restaurar
  // una pestaña descartada, Chrome lo saca todo del caché sin preguntar, y así nunca junta textos viejos con este código
  const VERSION_DATOS = { h: 'b44d2c4349', c: '5ef064aabd' };
  const H_BIN = 'datos/h.bin?v=' + VERSION_DATOS.h, C_BIN = 'datos/c.bin?v=' + VERSION_DATOS.c;

  let T = null;               // los textos, ya descifrados
  let estado = cargarEstado();
  let relojHoja = null;       // intervalo de la cuenta regresiva dentro de la hoja
  let brindado = false;

  // ?dev&ahora=ISO: la página arranca a esa hora y el reloj sigue corriendo desde ahí
  const desfase = (DEV && params.get('ahora')) ? new Date(params.get('ahora')) - Date.now() : 0;
  const ahora = () => new Date(Date.now() + desfase);

  /* ---------------- Estado guardado en el teléfono ---------------- */
  function cargarEstado() {
    const base = { platos: { el: false, ella: false }, velas: [false, false, false, false], tio: false, p24: false, p25: false, vistos: [] };
    try {
      const g = JSON.parse(localStorage.getItem(LS_ESTADO) || 'null');
      return g ? Object.assign(base, g) : base;
    } catch (e) { return base; }
  }
  function guardar() { try { localStorage.setItem(LS_ESTADO, JSON.stringify(estado)); } catch (e) {} }
  function marcarVisto(que) {
    if (!estado.vistos.includes(que)) { estado.vistos.push(que); guardar(); }
    $('#pista').classList.add('oculta');
  }

  /* ---------------- Descifrado ---------------- */
  let claveUsada = null;      // la clave que abrió los textos: con ella se abre también la canción

  /* Baja un archivo; con alProgreso(0..1) avisa cuánto lleva (la canción pesa 11,8 MB) */
  async function bajar(url, opciones, alProgreso) {
    const r = await fetch(url, opciones);
    if (!r.ok) throw new Error('red');
    const total = +r.headers.get('Content-Length') || 0;
    if (!alProgreso || !r.body) return new Uint8Array(await r.arrayBuffer());
    if (!total) { const b = new Uint8Array(await r.arrayBuffer()); alProgreso(1, b.length, b.length); return b; }
    const lector = r.body.getReader(), trozos = [];
    let llevo = 0;
    for (;;) {
      const { done, value } = await lector.read();
      if (done) break;
      trozos.push(value); llevo += value.length;
      alProgreso(Math.min(1, llevo / total), llevo, total);
    }
    const buf = new Uint8Array(llevo);
    let i = 0;
    for (const t of trozos) { buf.set(t, i); i += t.length; }
    return buf;
  }

  async function abrirCifrado(buf, clave) {
    const sal = buf.slice(0, 16), iv = buf.slice(16, 28), cifrado = buf.subarray(28);
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(clave), 'PBKDF2', false, ['deriveKey']);
    const llave = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: sal, iterations: 310000, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    try { return await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, llave, cifrado); }
    catch (e) { throw new Error('clave'); }
  }

  async function descifrar(clave) {
    const buf = precarga.h || await bajarConPaciencia(H_BIN, { cache: 'no-store' });
    const claro = await abrirCifrado(buf, clave);
    claveUsada = clave;
    return JSON.parse(new TextDecoder().decode(claro));
  }

  /* ---------------- La barra del comienzo (él, 21-dic) ----------------
     Antes de la clave se trae TODO lo que la página va a necesitar: los textos y su canción, los dos
     cifrados (no hace falta la clave para bajarlos). Las frases nunca dicen «descargar» ni «cargando»:
     son de la cena. La barra no corre más rápido que MIN_MS, para que las frases se alcancen a leer.
     Si la red falla tres veces, igual deja entrar: lo que falte se trae después, como antes. */
  const FRASES = [                // él eligió 5 frases de 2,5 s (21-dic)
    'Planchando el mantel…',
    'Calentando la cena…',
    'Buscando los fósforos para las velas…',
    'Envolviendo los paquetes…',
    'Sirviendo el vino…',
  ];
  const LISTA = 'La mesa está lista.';
  const ENREDO = 'Se enredó una guirnalda… un momentito.';
  const PASO_MS = 2500;                      // cada frase se queda al menos 2,5 s en pantalla
  const MIN_MS = PASO_MS * FRASES.length;    // con internet rápido, la barra dura esto
  const precarga = { h: null, c: null };

  /* Toda descarga reintenta sola (L-659 [CMS], 24-dic): recién cambiado de wifi el primer intento puede fallar.
     4 intentos, esperando 1,5 / 3 / 4,5 s entre uno y otro; nunca se guarda un fallo: el próximo uso vuelve a pedir. */
  const INTENTOS = 4;
  async function bajarConPaciencia(url, opciones, alProgreso, alFallar) {
    for (let intento = 1; ; intento++) {
      try { return await bajar(url, opciones, alProgreso); }
      catch (e) {
        if (intento >= INTENTOS) throw e;
        if (alFallar) alFallar();
        await new Promise((r) => setTimeout(r, intento * 1500));
      }
    }
  }

  function precargar() {
    const frase = $('#cargaFrase'), barra = $('#cargaBarra'), caja = $('#carga');
    const llevo = { h: 0, c: 0 }, total = { h: 4500, c: 12e6 };   // estimados hasta que el servidor diga
    let real = 0, listo = false, mostrada = -1, enredo = 0, cambio = 0;
    const t0 = performance.now();
    const cuenta = (q) => (p, l, t) => { llevo[q] = l; if (t) total[q] = t; real = Math.min(1, (llevo.h + llevo.c) / (total.h + total.c)); };
    const fallo = () => { enredo = performance.now() + 2500; };
    const poner = (texto) => {
      if (frase.textContent === texto) return;
      frase.classList.add('cambia');
      setTimeout(() => { frase.textContent = texto; frase.classList.remove('cambia'); }, 200);
    };
    return new Promise((resolver) => {
      const cancion = DEV ? 'material/Robot_Voices__Lover.mp3' : C_BIN;
      Promise.allSettled([
        DEV ? Promise.resolve(null) : bajarConPaciencia(H_BIN, { cache: 'no-store' }, cuenta('h'), fallo).then((b) => { precarga.h = b; }),
        bajarConPaciencia(cancion, {}, cuenta('c'), fallo).then((b) => { precarga.c = b; }),
      ]).then(() => { listo = true; real = 1; });
      (function marco() {
        const t = performance.now() - t0;
        const vista = Math.min(listo ? 1 : Math.min(real, 0.99), t / MIN_MS);
        barra.style.width = (vista * 100).toFixed(1) + '%';
        caja.setAttribute('aria-valuenow', Math.round(vista * 100));
        // Las frases avanzan de una en una y ninguna se va antes de PASO_MS, aunque la descarga dé un salto
        const ahoraMs = performance.now(), aguanto = ahoraMs - cambio >= PASO_MS;
        if (ahoraMs < enredo) poner(ENREDO);
        else if (vista >= 1 && aguanto) { poner(LISTA); setTimeout(resolver, 1200); return; }
        else if (mostrada < 0 || (aguanto && mostrada < Math.min(FRASES.length - 1, Math.floor(vista * FRASES.length)))) {
          mostrada++; cambio = ahoraMs; poner(FRASES[mostrada]);
        } else if (frase.textContent === ENREDO) poner(FRASES[mostrada]);
        requestAnimationFrame(marco);
      })();
    });
  }

  /* De la barra a la clave (él eligió la B, 21-dic): la frase se va, el bastón de caramelo crece hasta el
     alto del campo, se le van las rayas y queda blanco; ahí se cambia por el campo de verdad (mismo sitio,
     mismo alto), aparece «la clave de siempre» y el botón sube. La tarjeta crece sin saltar. ~1,8 s. */
  const TRANSICION_MS = 1800;
  async function mostrarClave() {
    const carga = $('#carga'), f = $('#formClave'), campo = $('#clave');
    const sinMovimiento = matchMedia('(prefers-reduced-motion: reduce)').matches || !carga.animate;
    if (sinMovimiento || carga.hidden) {
      carga.hidden = true; f.hidden = false; f.classList.add('llega'); campo.focus();
      return;
    }
    const tarjeta = $('.entrada-tarjeta'), frase = $('#cargaFrase'), barra = $('.carga-barra'), rayas = $('#cargaBarra');
    const boton = $('#formClave button');
    // El alto del campo de la clave, medido sin que se vea
    f.style.cssText = 'visibility:hidden;position:absolute;width:' + barra.offsetWidth + 'px';
    f.hidden = false;
    const altoCampo = campo.offsetHeight;
    f.hidden = true; f.style.cssText = '';
    const suave = 'cubic-bezier(.4,0,.2,1)';
    const fin = (a) => a.finished.catch(() => {});
    const anims = [
      frase.animate([
        { opacity: 1, height: frase.offsetHeight + 'px', minHeight: '0px', marginBottom: '14px' },
        { opacity: 0, height: '0px', minHeight: '0px', marginBottom: '0px' },
      ], { duration: 500, easing: suave, fill: 'forwards' }),
      carga.animate([{ marginTop: '4px', marginBottom: '8px' }, { marginTop: '0px', marginBottom: '0px' }],
        { duration: 500, easing: suave, fill: 'forwards' }),
      rayas.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 600, delay: 300, easing: 'ease-in', fill: 'forwards' }),
      barra.animate([
        { height: '14px', borderRadius: '8px', backgroundColor: '#eadfca',
          boxShadow: 'inset 0 1px 3px rgba(58,36,24,.3), 0 0 0 1px rgba(201,154,59,.55)' },
        { height: altoCampo + 'px', borderRadius: '10px', backgroundColor: '#fff',
          boxShadow: 'inset 0 0 0 1px rgba(58,36,24,.25), 0 0 0 0 rgba(201,154,59,0)' },
      ], { duration: 800, delay: 300, easing: suave, fill: 'forwards' }),
    ];
    await Promise.all(anims.map(fin));
    // Ya es un campo blanco del alto justo: se cambia por el de verdad y la tarjeta crece con el botón
    const alto0 = tarjeta.offsetHeight;
    carga.hidden = true; f.hidden = false; f.classList.add('aparece');
    anims.forEach((a) => a.cancel());
    const alto1 = tarjeta.offsetHeight;
    const crecer = tarjeta.animate([{ height: alto0 + 'px', overflow: 'hidden' }, { height: alto1 + 'px', overflow: 'hidden' }],
      { duration: 600, easing: suave });
    const subir = boton.animate([{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }],
      { duration: 600, delay: 100, easing: 'ease-out', fill: 'backwards' });
    await Promise.all([fin(crecer), fin(subir)]);
    campo.focus();
  }

  async function iniciar() {
    await precargar();
    if (DEV) {
      const r = await fetch('privado/textos.json', { cache: 'no-store' });
      return servir(await r.json());
    }
    const guardada = localStorage.getItem(LS_CLAVE);
    if (guardada) {
      try { return servir(await descifrar(guardada)); }
      catch (e) { if (e.message === 'clave') localStorage.removeItem(LS_CLAVE); }
    }
    mostrarClave();
  }

  $('#formClave').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const clave = $('#clave').value.trim();
    if (!clave) return;
    const boton = $('#formClave button'), msg = $('#claveMsg');
    boton.disabled = true; msg.textContent = 'poniendo la mesa…';
    try {
      const datos = await descifrar(clave);
      try { localStorage.setItem(LS_CLAVE, clave); } catch (e) {}
      msg.textContent = '';
      servir(datos);
    } catch (e) {
      msg.textContent = e.message === 'clave' ? 'Esa no es 💗 Inténtalo otra vez.' : 'No pude traer la mesa. Revisa el internet y vuelve a intentar.';
      boton.disabled = false;
    }
  });

  /* ---------------- La mesa ---------------- */
  function servir(datos) {
    T = datos;
    $('#tarjetaEl').textContent = T.tarjetas.el;
    $('#tarjetaElla').textContent = T.tarjetas.ella;
    $('#lugarEl').textContent = T.lugares.el;
    $('#lugarElla').textContent = T.lugares.ella;

    const entrada = $('#entrada');
    entrada.classList.add('sale');
    setTimeout(() => { entrada.hidden = true; }, 650);

    const escena = $('#escena'), mesa = $('#mesa');
    escena.hidden = false;
    $$('#mesa .obj').forEach((el, i) => el.style.setProperty('--orden', i));
    restaurar();
    mesa.classList.add('intro');
    setTimeout(() => {
      mesa.classList.remove('intro');
      mesa.classList.add('servida');
      Cancion.traer().catch(() => {});   // ya está bajada: solo se abre, para que el paquete suene en el acto
      marcarNuevos();
      Ayuda.iniciar();
    }, 3400);
    actualizarEtiqueta25();
    setInterval(actualizarEtiqueta25, 20000);
    window.addEventListener('resize', () => { if (brindado) juntarCopas(false); });
    if (estado.vistos.length) $('#pista').classList.add('oculta');
  }

  function restaurar() {
    for (const q of ['el', 'ella']) if (estado.platos[q]) $(`.plato[data-quien="${q}"]`).classList.add('destapado');
    estado.velas.forEach((v, i) => { if (v) $(`.vela[data-i="${i}"]`).classList.add('encendida'); });
    if (estado.tio) $('.vela-tio').classList.add('encendida');
    if (estado.p24) $('.paquete-24').classList.add('abierto');
    if (estado.p25) $('.paquete-25').classList.add('abierto');
    actualizarLuz();
  }

  /* Lo que no se ha tocado late suave; cada uno con su retraso, para que no laten todos a la vez */
  function marcarNuevos() {
    const tocado = {
      plato: (el) => estado.platos[el.dataset.quien],
      musica: () => estado.vistos.includes('caja'),
      vela: (el) => el.classList.contains('vela-tio') ? estado.tio : estado.velas[+el.dataset.i],
      paquete: (el) => estado['p' + el.dataset.p],
      copa: () => brindado,
    };
    $$('#mesa button.obj').forEach((el, i) => {
      const tipo = Object.keys(tocado).find((k) => el.classList.contains(k));
      el.classList.toggle('nuevo', !(tipo && tocado[tipo](el)));
      el.style.setProperty('--retraso', (i * 0.37 % 3.2).toFixed(2) + 's');
    });
  }
  const yaNoEsNuevo = (el) => el.classList.remove('nuevo');

  function actualizarLuz() {
    const n = estado.velas.filter(Boolean).length + (estado.tio ? 0.6 : 0);
    $('#mesa').style.setProperty('--luz', Math.min(1, n / 4.6).toFixed(2));
  }

  /* ---------------- Platos ---------------- */
  $$('.plato').forEach((el) => el.addEventListener('click', () => {
    const q = el.dataset.quien;
    yaNoEsNuevo(el);
    const primera = !estado.platos[q];
    el.classList.add('destapado');
    estado.platos[q] = true; guardar(); marcarVisto('plato');
    const p = T.platos[q];
    setTimeout(() => abrirHoja({ sobre: T.lugares[q], titulo: p.titulo, texto: p.texto }), primera ? 850 : 0);
  }));

  /* ---------------- Sonido: todo sintetizado con Web Audio (no hay archivos de audio) ----------------
     El contexto se crea o se despierta dentro de un toque: el navegador no deja sonar nada antes. */
  const Sonido = (() => {
    let ctx = null, salida = null, ruidoBuf = null;
    function contexto() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
        salida = ctx.createGain(); salida.gain.value = 0.9;
        const comp = ctx.createDynamicsCompressor();          // que los acordes no saturen
        const sala = ctx.createConvolver(); sala.buffer = impulso(1.8);
        const humedo = ctx.createGain(); humedo.gain.value = 0.28;
        salida.connect(comp); salida.connect(sala); sala.connect(humedo); humedo.connect(comp);
        comp.connect(ctx.destination);
      }
      if (ctx.state === 'suspended' && !document.hidden) ctx.resume();
      return ctx;
    }
    function impulso(seg) {                                   // eco de una sala pequeña, hecho de ruido que se apaga
      const n = Math.floor(ctx.sampleRate * seg), b = ctx.createBuffer(2, n, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = b.getChannelData(c);
        for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2);
      }
      return b;
    }
    function ruido() {
      if (!ruidoBuf) {
        ruidoBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const d = ruidoBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      return ruidoBuf;
    }
    function tono(t, f, g, tau) {
      const o = ctx.createOscillator(), a = ctx.createGain();
      o.frequency.value = f;
      a.gain.setValueAtTime(0, t);
      a.gain.linearRampToValueAtTime(g, t + 0.004);
      a.gain.setTargetAtTime(0, t + 0.004, tau);
      o.connect(a); a.connect(salida);
      o.start(t); o.stop(t + 0.01 + tau * 7);
    }
    /* Una púa de caja de música: la fundamental, un poco de octava y un «tin» inarmónico muy corto.
       Desafinada ±4 cents al azar: una caja de música de verdad nunca está perfecta. */
    function pua(t, f, g) {
      const tau = Math.min(1.1, Math.max(0.22, 0.6 * Math.pow(660 / f, 0.6)));
      const f0 = f * Math.pow(2, (Math.random() - 0.5) * 8 / 1200);
      tono(t, f0, g, tau);
      tono(t, f0 * 2, g * 0.1, tau * 0.4);
      if (f0 * 5.4 < 9000) tono(t, f0 * 5.4, g * 0.12, 0.04);
    }
    function soplo(t, frec, q, g, tau, dur) {
      const s = ctx.createBufferSource(), fil = ctx.createBiquadFilter(), a = ctx.createGain();
      s.buffer = ruido(); fil.type = 'bandpass'; fil.frequency.value = frec; fil.Q.value = q;
      a.gain.setValueAtTime(0, t);
      a.gain.linearRampToValueAtTime(g, t + 0.01);
      a.gain.setTargetAtTime(0, t + 0.01, tau);
      s.connect(fil); fil.connect(a); a.connect(salida);
      s.start(t, Math.random() * 0.4); s.stop(t + dur);
    }
    /* El fósforo: el raspón y luego el «fff» de la llama */
    function fosforo(suave) {
      if (!contexto()) return;
      const t = ctx.currentTime + 0.02, k = suave ? 0.5 : 1;
      soplo(t, 3200, 0.9, 0.2 * k, 0.07, 0.5);
      soplo(t + 0.05, 700, 0.7, 0.09 * k, 0.28, 1.2);
    }
    /* Para la vela pequeña: una campanita muy baja, después de prenderla */
    function campanita() {
      if (!contexto()) return;
      const t = ctx.currentTime + 0.9;
      tono(t, 1046.5, 0.06, 1.4);
      tono(t + 0.003, 1568, 0.025, 1.0);
      tono(t, 2093, 0.015, 0.5);
    }
    /* Papel de seda: varios roces cortos al azar */
    function papel() {
      if (!contexto()) return;
      const t = ctx.currentTime + 0.02;
      for (let i = 0; i < 7; i++) soplo(t + i * 0.07 + Math.random() * 0.05, 1800 + Math.random() * 2500, 0.6, 0.05 + Math.random() * 0.05, 0.03, 0.2);
    }
    /* Un arpegio con las púas de la caja de música (Do Mi Sol Do), para cuando algo se abre */
    function arpegio(retraso) {
      if (!contexto()) return;
      const t = ctx.currentTime + (retraso || 0);
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => pua(t + i * 0.11, f, 0.13));
    }
    /* Golpecito sobre la caja cerrada */
    function toc() {
      if (!contexto()) return;
      const t = ctx.currentTime + 0.01;
      tono(t, 150, 0.22, 0.05); tono(t, 95, 0.18, 0.08);
      soplo(t, 900, 0.8, 0.06, 0.03, 0.15);
    }
    /* Dos copas que chocan: parciales altos del cristal, uno de cada copa, apenas desafinados entre sí */
    function chin(en) {
      if (!contexto()) return;
      const t = ctx.currentTime + (en || 0);
      [[2490, 0.05, 0.9], [3720, 0.03, 0.55], [5130, 0.02, 0.3]].forEach(([f, g, tau]) => {
        tono(t, f, g, tau); tono(t + 0.002, f * 1.012, g * 0.8, tau * 0.9);
      });
      soplo(t, 6500, 1, 0.05, 0.008, 0.05);
    }
    document.addEventListener('visibilitychange', () => {
      if (!ctx) return;
      if (document.hidden) ctx.suspend(); else if (Caja.sonando) ctx.resume();
    });
    return { contexto, pua, fosforo, campanita, papel, arpegio, toc, chin, get ctx() { return ctx; } };
  })();

  /* ---------------- Caja de música: «Noche de paz» ----------------
     Franz Gruber, 1818 (dominio público). Notada aquí en Do, en 6/8, contando en corcheas.
     La melodía va una octava arriba de lo escrito para coro (registro de caja de música). */
  const NOTAS = (() => {
    const hz = (n) => {
      const m = /^([A-G])(#?)(\d)$/.exec(n);
      const semi = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]] + (m[2] ? 1 : 0);
      return 440 * Math.pow(2, (semi + 12 * (+m[3] + 1) - 69) / 12);
    };
    const melodia = [
      ['G5', 1.5], ['A5', .5], ['G5', 1], ['E5', 3],  ['G5', 1.5], ['A5', .5], ['G5', 1], ['E5', 3],   // Noche de paz, noche de amor
      ['D6', 2], ['D6', 1], ['B5', 3],                ['C6', 2], ['C6', 1], ['G5', 3],                 // todo duerme en derredor
      ['A5', 2], ['A5', 1], ['C6', 1.5], ['B5', .5], ['A5', 1], ['G5', 1.5], ['A5', .5], ['G5', 1], ['E5', 3],
      ['A5', 2], ['A5', 1], ['C6', 1.5], ['B5', .5], ['A5', 1], ['G5', 1.5], ['A5', .5], ['G5', 1], ['E5', 3],
      ['D6', 2], ['D6', 1], ['F6', 1.5], ['D6', .5], ['B5', 1], ['C6', 3], ['E6', 3],
      ['C6', 1.5], ['G5', .5], ['E5', 1], ['G5', 1.5], ['F5', .5], ['D5', 1], ['C5', 6],
    ];
    // Un acorde por compás (dos donde cambia a mitad): bajo en el 1.er pulso, otra nota en el 2.º
    const acorde = { C: ['C4', 'E4', 'G4'], G: ['G3', 'B3', 'D4'], F: ['F3', 'A3', 'C4'] };
    const compases = ['C', 'C', 'G', 'C', 'F', 'C', 'F', 'C', 'G', 'C', 'CG', 'C'];
    const lista = [];
    let p = 0;
    for (const [n, d] of melodia) { lista.push({ p, f: hz(n), g: 0.2, mel: true }); p += d; }
    compases.forEach((c, i) => {
      const a1 = acorde[c[0]], a2 = acorde[c[1] || c[0]];
      lista.push({ p: i * 6, f: hz(a1[0]), g: 0.11 }, { p: i * 6, f: hz(a1[1]), g: 0.06 }, { p: i * 6 + 3, f: hz(a2[2]), g: 0.08 });
    });
    lista.sort((a, b) => a.p - b.p);
    lista.largo = 75;                // 72 corcheas + un respiro antes de volver a empezar
    return lista;
  })();

  const musica = $('.musica'), manivela = $('.manivela');
  const reducido = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* El motor: la «posición» avanza en corcheas a la velocidad del momento; cada 25 ms se agendan
     las notas que caen en los próximos 150 ms. Así la velocidad puede cambiar sin cortar nada. */
  const Caja = (() => {
    const CORCHEA = 0.36;            // segundos por corchea a velocidad 1 (negra con puntillo ≈ 56)
    let sonando = false, cerrando = false, girando = false;
    let pos = 0, tRef = 0, vel = 0, siguiente = 0, vuelta = 0, reloj = null;
    let giroVel = 1, ultMov = 0, notas = 0;

    function iniciar() {
      const c = Sonido.contexto();
      if (!c) return;
      if (!sonando) { pos = 0; siguiente = 0; vuelta = 0; vel = 0.55; }
      sonando = true; cerrando = false;
      tRef = c.currentTime;
      clearInterval(reloj); reloj = setInterval(paso, 25);
      paso();
    }
    function parar() { if (sonando) cerrando = true; }      // la cuerda se acaba: se frena hasta callarse
    function detener() { clearInterval(reloj); reloj = null; sonando = false; cerrando = false; girando = false; }

    function paso() {
      const c = Sonido.ctx, ahoraA = c.currentTime, dt = Math.max(0, ahoraA - tRef);
      tRef = ahoraA;
      let meta = 1, lento = 0.9;
      if (cerrando) { meta = 0; lento = 0.7; }
      else if (girando) { meta = performance.now() - ultMov > 160 ? 0.25 : giroVel; lento = 0.18; }
      vel += (meta - vel) * (1 - Math.exp(-dt / lento));
      pos += dt * vel / CORCHEA;
      if (cerrando && vel < 0.04) { detener(); return; }
      const r = vel / CORCHEA;                                  // corcheas por segundo
      while (r > 0.05) {
        const n = NOTAS[siguiente], p = vuelta * NOTAS.largo + n.p;
        const t = ahoraA + (p - pos) / r;
        if (t > ahoraA + 0.15) break;
        if (p >= pos - 0.25) {
          Sonido.pua(Math.max(ahoraA, t), n.f, n.g * (cerrando ? Math.min(1, 0.3 + vel * 1.5) : 1));
          notas++;
          if (n.mel) notaQueFlota(Math.max(0, t - ahoraA));
        }
        if (++siguiente >= NOTAS.length) { siguiente = 0; vuelta++; }
      }
      manivela.style.rotate = (pos * 60 % 360).toFixed(1) + 'deg';  // una vuelta por compás
    }
    /* El dedo: lo que recorre por segundo, medido en vueltas de una manivela de radio `radio` */
    function mover(px, ms, radio) {
      if (ms <= 0) return;
      const vueltas = (px / (ms / 1000)) / (2 * Math.PI * radio);
      giroVel += (Math.min(2.6, Math.max(0.25, vueltas / 1.1)) - giroVel) * 0.35;
      ultMov = performance.now();
    }
    function girar(si) { girando = si; if (si) { giroVel = vel || 1; ultMov = performance.now(); } }
    return { iniciar, parar, mover, girar,
      get sonando() { return sonando; }, get vel() { return vel; }, get notas() { return notas; } };
  })();

  /* Las notitas doradas que salen de la caja mientras suena */
  let flotando = 0;
  function notaQueFlota(retraso, donde = musica) {
    if (reducido || flotando > 6) return;
    flotando++;
    setTimeout(() => {
      const s = document.createElement('span');
      s.className = 'nota-flota';
      s.textContent = Math.random() < 0.6 ? '♪' : '♫';
      const dx = (Math.random() * 2 - 1) * 60;
      donde.append(s);
      const a = s.animate([
        { opacity: 0, transform: 'translate(-50%, 0) scale(.6)' },
        { opacity: 1, offset: 0.2 },
        { opacity: 0, transform: `translate(calc(-50% + ${dx}%), -260%) scale(1) rotate(${dx / 4}deg)` },
      ], { duration: 1700, easing: 'ease-out' });
      a.onfinish = () => { s.remove(); flotando--; };
    }, retraso * 1000);
  }

  /* ---------------- Su canción (paquete del 24, D-14) ----------------
     La hizo él para sonar EN BUCLE: se repite sin fin y entre el final y el comienzo hay un fundido
     cruzado de 5 s (lo eligió él: privado/pruebas/bucle-fundido-5s.mp3). Al archivo no se le toca nada.
     Dos <audio> que se turnan: 5 s antes del final, el otro arranca desde 0 y se cruzan con potencia
     constante (coseno/seno, como el qsin de ffmpeg con que se hizo la prueba). No pasa por Web Audio:
     ni la sala ni el compresor de la caja. Viaja cifrada en datos/c.bin con la misma clave y se abre a
     un Blob. Con la pestaña oculta se pausa (los relojes de una pestaña oculta se frenan y el cruce
     fallaría) y sigue al volver. La caja de música y la canción nunca suenan a la vez. */
  const Cancion = (() => {
    const FUNDIDO = 5;
    let url = null, cargando = null, progreso = 0, error = false;
    let els = [], actual = 0, cruzando = false, sonando = false, reloj = null, dormida = false, vueltas = 0, ultNota = 0;
    const oyentes = new Set();
    const emitir = () => oyentes.forEach((f) => f());

    function traer() {
      if (url) return Promise.resolve();
      if (!cargando) {
        error = false; progreso = 0; emitir();
        const alProgreso = (p) => { progreso = p; emitir(); };
        cargando = (async () => {
          // Normalmente ya llegó con la barra del comienzo: aquí solo se abre. Si no alcanzó a llegar, se trae ahora.
          const crudo = precarga.c || await bajarConPaciencia(DEV ? 'material/Robot_Voices__Lover.mp3' : C_BIN, {}, alProgreso);
          precarga.c = null;
          const datos = DEV ? crudo : await abrirCifrado(crudo, claveUsada);
          url = URL.createObjectURL(new Blob([datos], { type: 'audio/mpeg' }));
          els = [new Audio(url), new Audio(url)];
          els.forEach((e) => { e.preload = 'auto'; });
          emitir();
        })().catch((e) => { cargando = null; error = true; emitir(); throw e; });
      }
      return cargando;
    }

    function paso() {
      const a = els[actual], b = els[1 - actual], d = a.duration;
      if (!isFinite(d) || !d) return;
      const falta = d - a.currentTime;
      if (!cruzando && falta <= FUNDIDO) {
        cruzando = true;
        b.currentTime = 0; b.volume = 0;
        b.play().catch(() => {});
      }
      if (cruzando) {
        const p = Math.min(1, Math.max(0, 1 - falta / FUNDIDO));
        a.volume = Math.cos(p * Math.PI / 2);
        b.volume = Math.sin(p * Math.PI / 2);
        if (p >= 1 || a.ended) {
          a.pause(); a.volume = 1; b.volume = 1;
          actual = 1 - actual; cruzando = false; vueltas++;
        }
      }
      const t = performance.now();                       // una notita del paquete de vez en cuando
      if (t - ultNota > 2600) { ultNota = t; notaQueFlota(0, $('.paquete-24')); }
    }

    async function tocar() {
      dormida = false;
      await traer();
      if (musica.classList.contains('abierta')) cerrarCaja();
      const quienes = cruzando ? els : [els[actual]];
      try { await Promise.all(quienes.map((e) => e.play())); }
      catch (e) { quienes.forEach((x) => x.pause()); sonando = false; emitir(); return false; }  // el navegador no dejó: que la toque ella
      sonando = true;
      clearInterval(reloj); reloj = setInterval(paso, 40);
      emitir();
      return true;
    }
    function pausar() {
      sonando = false; clearInterval(reloj); reloj = null;
      els.forEach((e) => e.pause());
      emitir();
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && sonando) { pausar(); dormida = true; }
      else if (!document.hidden && dormida) tocar().catch(() => {});
    });

    return {
      traer, tocar, pausar, oyentes, FUNDIDO,
      get sonando() { return sonando; }, get lista() { return !!url; }, get cargando() { return !!cargando && !url; },
      get progreso() { return progreso; }, get error() { return error; },
      // solo para la prueba (?dev): saltar cerca del final y mirar el cruce
      get estadoPrueba() { return { actual, cruzando, vueltas, t: els.map((e) => +e.currentTime.toFixed(2)), v: els.map((e) => +e.volume.toFixed(2)), pausado: els.map((e) => e.paused), d: els[0] && els[0].duration }; },
      saltar(seg) { els[actual].currentTime = seg; },
      // Para el título que va con la canción: dónde va la que suena y, en el cruce, la que entra
      get momento() {
        const a = els[actual], b = els[1 - actual];
        return a ? { t: a.currentTime, d: a.duration, cruzando, tEntra: b ? b.currentTime : 0, vueltas } : null;
      },
    };
  })();
  // Mientras suena, el paquete abierto brilla suave (para que se sepa de dónde sale y dónde se pausa)
  Cancion.oyentes.add(() => $('.paquete-24').classList.toggle('sonando', Cancion.sonando));

  /* El título que va con la canción: un solo título a la vez, con los segundos que dio él (22-dic):
     «Robot Voices» entra en 0:13 y sale en 2:21; «Lover» entra en 2:32 y sale en 4:53; cada fundido dura
     7 s y arranca en ese segundo. «Lover» termina de irse a los 5:00, después del final del archivo
     (4:55,95): ese tramo cae en el cruce del bucle y se cuenta sobre la copia que entra, como si la canción
     siguiera. Todo sale del tiempo de la canción, no de un reloj aparte: con pausa el título se queda como
     está, y si se adelanta o se atrasa, se acomoda solo. */
  const TITULOS_EN = [[13, 141], [152, 293]];   // [entra, sale] en segundos, uno por título
  const FUNDIDO_TITULO = 7;
  function opEnVuelta(cual, t) {
    const [entra, sale] = TITULOS_EN[cual], k = (x) => Math.min(1, Math.max(0, x / FUNDIDO_TITULO));
    return Math.min(k(t - entra), k(sale + FUNDIDO_TITULO - t));
  }
  function tituloEn(m) {
    if (!m || !isFinite(m.d) || !m.d) return { cual: 0, op: 0 };
    // Los tiempos que cuentan: la vuelta que suena y, si hay, la anterior estirada (la copia nueva arrancó FUNDIDO s antes del final)
    const vueltas = [m.t];
    if (m.cruzando) vueltas.push(m.tEntra);
    else if (m.vueltas > 0) vueltas.push(m.t + m.d - Cancion.FUNDIDO);
    let mejor = { cual: 0, op: 0 };
    for (const t of vueltas) for (const cual of [0, 1]) {
      const op = opEnVuelta(cual, t);
      if (op > mejor.op) mejor = { cual, op };
    }
    return mejor;
  }

  /* El reproductor que va en la hoja del paquete 24 */
  function reproductor() {
    const caja = document.createElement('div');
    caja.className = 'reproductor';
    const boton = document.createElement('button');
    boton.type = 'button'; boton.className = 'repro-boton';
    const nombre = document.createElement('p');
    nombre.className = 'repro-nombre';
    const titulos = T.paquete24.titulos || [];
    nombre.textContent = titulos[0] || '';
    nombre.style.opacity = 0;
    const estadoTxt = document.createElement('p');
    estadoTxt.className = 'repro-estado';
    caja.append(boton, nombre, estadoTxt);

    const pintar = () => {
      const C = Cancion;
      const e = C.sonando ? 'sonando' : C.error ? 'error' : C.cargando ? 'cargando' : 'quieta';
      caja.dataset.estado = e;
      boton.textContent = C.sonando ? '❚❚' : '▶';
      boton.setAttribute('aria-label', C.sonando ? 'Pausar la canción' : 'Tocar la canción');
      estadoTxt.textContent = {
        sonando: 'sonando · vuelve a empezar sola',
        error: 'No pude traer la canción. Revisa el internet y toca ▶ otra vez.',
        cargando: `trayendo la canción… ${Math.round(C.progreso * 100)} %`,
        quieta: 'toca ▶ para escucharla',
      }[e];
    };
    boton.addEventListener('click', () => {
      if (Cancion.sonando) Cancion.pausar();
      else Cancion.tocar().catch(() => {});
    });
    Cancion.oyentes.add(pintar);
    let cuadro = 0;
    (function seguir() {
      const { cual, op } = tituloEn(Cancion.momento);
      if (nombre.textContent !== titulos[cual]) nombre.textContent = titulos[cual] || '';
      nombre.dataset.cual = cual;
      nombre.style.opacity = op.toFixed(3);
      cuadro = requestAnimationFrame(seguir);
    })();
    caja.quitar = () => { Cancion.oyentes.delete(pintar); cancelAnimationFrame(cuadro); };
    pintar();
    return caja;
  }

  function abrirCaja() {
    if (Cancion.sonando) Cancion.pausar();     // la caja y la canción no suenan a la vez
    yaNoEsNuevo(musica);
    musica.classList.add('abierta');
    Caja.iniciar();
    const primera = !estado.vistos.includes('caja');
    marcarVisto('caja');
    // La hoja solo la primera vez: después la caja es para jugar con la manivela
    if (primera) setTimeout(() => { abrirHoja({ sobre: 'caja de música', titulo: T.caja.titulo, texto: T.caja.texto }); trasHoja = pistaManivela; }, 1400);
    else pistaManivela();
  }
  function cerrarCaja() { musica.classList.remove('abierta'); Caja.parar(); }
  function pistaManivela() {
    if (!estado.vistos.includes('manivela') && musica.classList.contains('abierta')) avisar('Gira el dedo sobre la caja: más rápido, más despacio…');
  }

  /* Toque = abrir o cerrar; arrastrar sobre la caja abierta = girar la manivela.
     Se abre en pointerup (en el teléfono es ahí donde el navegador deja arrancar el sonido). */
  let gesto = null;
  musica.addEventListener('pointerdown', (e) => {
    if (!musica.classList.contains('abierta')) return;
    gesto = { x: e.clientX, y: e.clientY, t: performance.now(), recorrido: 0 };
    try { musica.setPointerCapture(e.pointerId); } catch (err) {}
    Caja.girar(true);
  });
  musica.addEventListener('pointermove', (e) => {
    if (!gesto) return;
    const t = performance.now(), d = Math.hypot(e.clientX - gesto.x, e.clientY - gesto.y);
    gesto.recorrido += d;
    Caja.mover(d, t - gesto.t, musica.getBoundingClientRect().width * 0.35);
    gesto.x = e.clientX; gesto.y = e.clientY; gesto.t = t;
    if (gesto.recorrido > 80 && !estado.vistos.includes('manivela')) { estado.vistos.push('manivela'); guardar(); }
  });
  musica.addEventListener('pointerup', () => {
    if (!gesto) { abrirCaja(); return; }
    const fueToque = gesto.recorrido < 12;
    gesto = null; Caja.girar(false);
    if (fueToque) cerrarCaja();
  });
  musica.addEventListener('pointercancel', () => { if (gesto) { gesto = null; Caja.girar(false); } });
  // Teclado o clic sin puntero (e.detail === 0): abre o cierra
  musica.addEventListener('click', (e) => {
    if (e.detail !== 0) return;
    if (musica.classList.contains('abierta')) cerrarCaja(); else abrirCaja();
  });

  /* ---------------- Velas ---------------- */
  // Cada llama con su propio ritmo, para que no titilen todas a la vez
  $$('.vela').forEach((v) => {
    const tio = v.classList.contains('vela-tio');
    v.style.setProperty('--d1', ((tio ? 2.3 : 1.05) + Math.random() * 0.6).toFixed(2) + 's');
    v.style.setProperty('--d2', ((tio ? 4.2 : 1.7) + Math.random() * 1.2).toFixed(2) + 's');
    v.style.setProperty('--fase', (-Math.random() * 3).toFixed(2) + 's');
  });
  function prender(el) {
    el.classList.add('encendida', 'prendiendo');
    setTimeout(() => el.classList.remove('prendiendo'), el.classList.contains('vela-tio') ? 2600 : 1300);
  }

  $$('.vela:not(.vela-tio)').forEach((el) => el.addEventListener('click', () => {
    const i = +el.dataset.i, mes = T.velas.meses[i];
    yaNoEsNuevo(el);
    if (!estado.velas[i]) {
      estado.velas[i] = true; prender(el); Sonido.fosforo(); guardar(); actualizarLuz();
      if (estado.velas.every(Boolean)) {
        marcarVisto('velas');
        setTimeout(() => abrirHoja({ sobre: 'cuatro velas', titulo: T.velas.titulo, texto: T.velas.texto }), 1100);
        return;
      }
      const faltan = estado.velas.filter((v) => !v).length;
      avisar(`${mes.nombre} · ${mes.frase}`, faltan);
    } else {
      avisar(`${mes.nombre} · ${mes.frase}`);
    }
  }));
  const velaTio = $('.vela-tio');
  velaTio.addEventListener('click', () => {
    yaNoEsNuevo(velaTio);
    const primera = !estado.tio;
    if (primera) { prender(velaTio); Sonido.fosforo(true); Sonido.campanita(); }
    estado.tio = true; guardar(); actualizarLuz();
    setTimeout(() => abrirHoja({ sobre: T.tio.sobre, titulo: T.tio.titulo, texto: T.tio.texto }), primera ? 2200 : 0);
  });

  /* ---------------- Chispitas doradas (paquetes y brindis): puntos redondos, no estrellas ---------------- */
  function chispas(x, y, n, alcance) {
    if (reducido) return;
    const mesa = $('#mesa'), m = mesa.getBoundingClientRect();
    for (let i = 0; i < n; i++) {
      const s = document.createElement('span');
      s.className = 'chispa';
      s.style.left = (x - m.left) + 'px'; s.style.top = (y - m.top) + 'px';
      mesa.append(s);
      const ang = Math.random() * Math.PI * 2, d = alcance * (0.45 + Math.random() * 0.55);
      const a = s.animate([
        { transform: 'translate(-50%, -50%) scale(1)', opacity: 1 },
        { transform: `translate(calc(-50% + ${Math.cos(ang) * d}px), calc(-50% + ${Math.sin(ang) * d}px)) scale(.3)`, opacity: 0 },
      ], { duration: 700 + Math.random() * 500, easing: 'cubic-bezier(.1,.7,.3,1)' });
      a.onfinish = () => s.remove();
    }
  }
  const centro = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.width]; };

  /* ---------------- Paquetes ----------------
     Abrir: se suelta el moño y las dos tiras se van cada una a un lado (desatando), después se levanta
     la tapa y se esponja el papel de seda (abierto + recien). Al recargar, solo «abierto»: sin función. */
  function abrirPaquete(el, alFinal) {
    el.classList.add('desatando');
    Sonido.papel();
    setTimeout(() => {
      el.classList.add('abierto', 'recien');
      Sonido.papel(); Sonido.arpegio(0.15);
      if (navigator.vibrate) navigator.vibrate(18);
      const [x, y, w] = centro(el); chispas(x, y, 14, w * 0.9);
    }, 600);
    setTimeout(() => el.classList.remove('desatando', 'recien'), 2400);
    setTimeout(alFinal, 1500);
  }

  const p24 = $('.paquete-24'), p25 = $('.paquete-25');
  p24.addEventListener('click', () => {
    yaNoEsNuevo(p24);
    const hoja = () => abrirHoja({ sobre: T.paquete24.sobre, titulo: T.paquete24.titulo, texto: T.paquete24.texto, extra: reproductor() });
    if (estado.p24) { hoja(); return; }
    estado.p24 = true; guardar(); marcarVisto('p24');
    // La canción ya llegó con la barra del comienzo (él, 21-dic) y se abre al servir la mesa; si no, se trae aquí.
    // La primera vez arranca sola (el toque cuenta como permiso del navegador).
    Cancion.traer().catch(() => {});
    abrirPaquete(p24, () => { hoja(); Cancion.tocar().catch(() => {}); });
  });

  const abre25 = () => new Date(T.paquete25.abre);
  p25.addEventListener('click', () => {
    yaNoEsNuevo(p25);
    if (ahora() < abre25()) {
      p25.classList.remove('sacude'); void p25.offsetWidth; p25.classList.add('sacude');
      Sonido.toc();
      abrirHoja({
        sobre: T.paquete25.sobre, titulo: T.paquete25.cerrado_titulo,
        texto: [{ clase: 'reloj', id: 'relojHoja', texto: cuentaRegresiva() }, ...T.paquete25.cerrado_texto],
      });
      relojHoja = setInterval(() => {
        const r = $('#relojHoja');
        if (!r) return;
        // Llegó la hora mientras miraba la cuenta: se cierra la hoja y el paquete avisa
        if (ahora() >= abre25()) {
          cerrarHoja(); actualizarEtiqueta25();
          p25.classList.remove('sacude'); void p25.offsetWidth; p25.classList.add('sacude');
          Sonido.arpegio(0.1);
          if (navigator.vibrate) navigator.vibrate([30, 60, 30]);
          avisar('Ya se puede abrir 💗');
          return;
        }
        r.textContent = cuentaRegresiva();
      }, 1000);
      return;
    }
    const hoja = () => abrirHoja({
      sobre: T.paquete25.sobre, titulo: T.paquete25.titulo,
      texto: [...T.paquete25.carta, { clase: 'firma', texto: T.paquete25.firma }],
    });
    if (estado.p25) { hoja(); return; }
    estado.p25 = true; guardar(); marcarVisto('p25'); actualizarEtiqueta25();
    abrirPaquete(p25, hoja);
  });

  function cuentaRegresiva() {
    let s = Math.max(0, Math.floor((abre25() - ahora()) / 1000));
    const d = Math.floor(s / 86400); s %= 86400;
    const h = Math.floor(s / 3600); s %= 3600;
    const m = Math.floor(s / 60); s %= 60;
    const dos = (n) => String(n).padStart(2, '0');
    return (d ? `${d} ${d === 1 ? 'día' : 'días'} · ` : '') + `${dos(h)}:${dos(m)}:${dos(s)}`;
  }

  function actualizarEtiqueta25() {
    if (!T) return;
    const et = $('#etiqueta25');
    if (estado.p25) { et.textContent = T.paquete25.etiqueta_abierto; return; }
    const falta = abre25() - ahora();
    if (falta <= 0) { et.textContent = T.paquete25.etiqueta_lista; p25.classList.add('nuevo'); return; }
    const horas = Math.floor(falta / 3600000), min = Math.floor(falta / 60000) % 60;
    et.textContent = falta < 12 * 3600000 ? `25 · en ${horas} h ${min} min` : T.paquete25.etiqueta;
  }

  /* ---------------- El brindis ---------------- */
  $$('.copa').forEach((el) => el.addEventListener('click', () => {
    if (brindado) { abrirHoja({ sobre: T.brindis.sobre, titulo: T.brindis.titulo, texto: T.brindis.texto }); return; }
    const faltan = REQUISITOS_BRINDIS.filter((r) => !estado.vistos.includes(r));
    if (faltan.length) {
      el.classList.remove('sacude'); void el.offsetWidth;
      el.animate([{ rotate: '0deg' }, { rotate: '-8deg' }, { rotate: '6deg' }, { rotate: '0deg' }], { duration: 450 });
      Sonido.toc();
      avisar(T.aviso_brindis + faltan.map((f) => T.falta[f]).join(', ') + '.');
      return;
    }
    brindado = true;
    Ayuda.brindando();
    $$('.copa').forEach(yaNoEsNuevo);
    marcarVisto('brindis');
    juntarCopas(true);
  }));

  /* Lleva las dos copas al centro de la mesa, una frente a la otra, y las hace chocar */
  function juntarCopas(conChoque) {
    const mesa = $('#mesa').getBoundingClientRect();
    const vertical = mesa.height > mesa.width;
    const cx = mesa.left + mesa.width / 2, cy = mesa.top + mesa.height / 2;
    $$('.copa').forEach((c) => {
      c.style.transition = conChoque ? '' : 'none';
      c.style.transform = 'none';
      const r = c.getBoundingClientRect();
      const lado = r.width * 0.47 * (c.dataset.quien === 'el' ? 1 : -1);
      const tx = vertical ? cx : cx + lado;
      const ty = vertical ? cy - lado : cy;
      c.classList.add('brindando');
      void c.offsetWidth;
      c.style.transform = `translate(${tx - (r.left + r.width / 2)}px, ${ty - (r.top + r.height / 2)}px)`;
    });
    if (!conChoque) return;
    // El «chin» se agenda ya, dentro del toque, para que suene justo cuando se tocan
    Sonido.chin(1.15);
    setTimeout(() => {
      // Se inclinan una hacia la otra al chocar, el vino se mece y salen chispitas donde se tocan
      $$('.copa').forEach((c) => {
        const lado = c.dataset.quien === 'el' ? 1 : -1;
        c.animate([{ scale: '1', rotate: '0deg' }, { scale: '1.12', rotate: `${-7 * lado}deg` }, { scale: '1', rotate: '0deg' }], { duration: 420, easing: 'ease-out' });
        c.classList.remove('choque'); void c.offsetWidth; c.classList.add('choque');
      });
      if (navigator.vibrate) navigator.vibrate([35, 90, 25]);
      const [x, y, w] = centro($('#mesa'));
      chispas(x, y, 18, Math.min(w, 600) * 0.16);
      $('#mesa').classList.add('brindada');
      setTimeout(() => abrirHoja({ sobre: T.brindis.sobre, titulo: T.brindis.titulo, texto: T.brindis.texto }), 900);
    }, 1150);
  }

  /* ---------------- Hoja y avisos ---------------- */
  let trasHoja = null;        // algo que hacer al cerrar la hoja (la pista de la manivela)
  let extraHoja = null;       // algo vivo dentro de la hoja (el reproductor): se suelta al cerrarla
  function soltarExtra() { if (extraHoja && extraHoja.quitar) extraHoja.quitar(); extraHoja = null; }
  function abrirHoja({ sobre, titulo, texto, extra }) {
    trasHoja = null;
    soltarExtra();
    $('#hojaSobre').textContent = sobre || '';
    $('#hojaTitulo').textContent = titulo || '';
    const cont = $('#hojaTexto');
    cont.replaceChildren();
    for (const t of texto || []) {
      const p = document.createElement('p');
      const item = typeof t === 'string' ? { texto: t } : t;
      p.textContent = item.texto;
      if (item.clase) p.className = item.clase;
      if (item.id) p.id = item.id;
      if (item.quien) {
        p.classList.add('cita');
        const q = document.createElement('span');
        q.className = 'quien'; q.textContent = item.quien;
        p.append(q);
      }
      if (/\[BORRADOR/.test(item.texto)) p.classList.add('borrador');
      cont.append(p);
    }
    if (extra) { cont.append(extra); extraHoja = extra; }
    $('#velo').hidden = false;
    const hoja = $('#hoja');
    hoja.hidden = false;
    hoja.scrollTop = 0;
    $('#hojaCerrar').focus({ preventScroll: true });
  }
  function cerrarHoja() {
    clearInterval(relojHoja); relojHoja = null;
    soltarExtra();
    $('#hoja').hidden = true; $('#velo').hidden = true;
    if (trasHoja) { const f = trasHoja; trasHoja = null; setTimeout(f, 350); }
    Ayuda.alCerrarHoja();
  }
  $('#hojaCerrar').addEventListener('click', cerrarHoja);
  $('#velo').addEventListener('click', () => { if (Ayuda.abierta()) Ayuda.cerrar(); else cerrarHoja(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (Ayuda.abierta()) Ayuda.cerrar(); else cerrarHoja(); } });

  let avisoT = null;
  function avisar(texto, faltan) {
    const a = $('#aviso');
    a.textContent = texto + (faltan ? ` · ${T.velas.faltan.replace('{n}', faltan)}` : '');
    a.classList.add('visible');
    clearTimeout(avisoT);
    avisoT = setTimeout(() => a.classList.remove('visible'), 3200);
  }

  /* ---------------- Ayuda (él, 24-dic) ----------------
     El «?» de la cabecera abre «¿Qué puedo hacer aquí?»: lo que falta por ver (del estado que ya se guarda), cómo se usa
     cada cosa con su «Muéstrame», la guía otra vez y, fijo al pie, «Pregúntale a Isaac» (WhatsApp). La primera vez, una
     guía de 3 pasos que avanza cuando ella hace la cosa. Y tips sueltos si se queda quieta. Todos los textos vienen
     cifrados (T.ayuda): aquí solo está el cómo. Nunca dicen qué hay dentro de nada. */
  const Ayuda = (() => {
    const panel = $('#ayuda'), boton = $('#ayudaBoton'), guiaEl = $('#guia');
    const QUE = { platos: '.plato', velas: '.vela', caja: '.musica', paquetes: '.paquete', musica: '.paquete-24', brindis: '.copa' };
    const visto = (q) => estado.vistos.includes(q);
    const p25Listo = () => ahora() >= abre25();
    const cuando25 = () => (ahora().toDateString() === abre25().toDateString() ? T.ayuda.falta.hoy : T.ayuda.falta.manana);
    const abierta = () => !panel.hidden;
    let guiaPaso = -1, guiaReloj = null, senalaReloj = null;

    function falta() {
      const F = T.ayuda.falta, de = (n, t) => `${n} ${F.de} ${t}`;
      const nPlatos = +!!estado.platos.el + +!!estado.platos.ella, nVelas = estado.velas.filter(Boolean).length;
      // El del 25 antes de las 7:00 no cuenta como faltante: se avisa aparte que hay que volver
      const totalP = p25Listo() || estado.p25 ? 2 : 1, nP = +!!estado.p24 + +!!estado.p25;
      const listoBrindis = REQUISITOS_BRINDIS.every(visto);
      const filas = [
        [F.platos, de(nPlatos, 2), nPlatos === 2],
        [F.velas, de(nVelas, 4), nVelas === 4],
        [F.tio, estado.tio ? F.ya : F.falta, !!estado.tio],
        [F.caja, visto('caja') ? F.ya : F.falta, visto('caja')],
        [F.paquetes, de(nP, totalP), nP === totalP],
        [F.brindis, visto('brindis') ? F.ya : listoBrindis ? F.puedes : F.primero, visto('brindis')],
      ];
      return { filas, nota: totalP === 1 ? F.p25_espera.replace('{cuando}', cuando25()) : '', todo: filas.every((f) => f[2]) };
    }

    function pintar() {
      const A = T.ayuda;
      $('#ayudaTitulo').textContent = A.titulo;
      const f = falta(), caja = $('#ayudaFalta');
      caja.replaceChildren();
      const h = document.createElement('h4'); h.textContent = A.falta_titulo; caja.append(h);
      const ul = document.createElement('ul');
      for (const [que, cuanto, listo] of f.filas) {
        const li = document.createElement('li');
        if (listo) li.className = 'listo';
        const a = document.createElement('span'), b = document.createElement('span');
        a.textContent = que; b.textContent = cuanto; li.append(a, b); ul.append(li);
      }
      caja.append(ul);
      for (const [cls, txt] of [['todo', f.todo ? A.falta.todo : ''], ['nota', f.nota]]) {
        if (!txt) continue;
        const p = document.createElement('p'); p.className = cls; p.textContent = txt; caja.append(p);
      }
      const lista = $('#ayudaCosas');
      lista.replaceChildren();
      for (const c of A.cosas) {
        if (c.tras && !estado[c.tras]) continue;          // la música solo cuando ya abrió el paquete del 24: no se adelanta
        const li = document.createElement('li');
        const div = document.createElement('div'), t = document.createElement('strong'), p = document.createElement('p');
        t.textContent = c.titulo; p.textContent = c.texto.replace('{cuando}', cuando25());
        div.append(t, p);
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'ayuda-muestrame'; b.textContent = A.muestrame; b.dataset.cosa = c.id;
        b.addEventListener('click', () => muestrame(c.id));
        li.append(div, b); lista.append(li);
      }
      $('#ayudaGuia').textContent = A.guia_otra;
      const isaac = $('#ayudaIsaac');
      isaac.textContent = A.preguntar;
      isaac.href = `https://wa.me/${A.whatsapp}?text=${encodeURIComponent(A.mensaje)}`;
    }

    function abrir() {
      if (guiaPaso === 2) terminarGuia();
      pintar();
      $('#aviso').classList.remove('visible');
      $('#velo').hidden = false;
      panel.hidden = false;
      $('.ayuda-cuerpo').scrollTop = 0;
      $('#ayudaCerrar').focus({ preventScroll: true });
    }
    function cerrar() {
      if (!abierta()) return;
      panel.hidden = true;
      if ($('#hoja').hidden) $('#velo').hidden = true;
      boton.focus({ preventScroll: true });
    }
    function muestrame(id) {
      cerrar();
      const els = $$('#mesa ' + QUE[id]);
      clearTimeout(senalaReloj);
      $$('#mesa .senala').forEach((e) => e.classList.remove('senala'));
      void document.body.offsetWidth;                       // para que la animación arranque de nuevo si se pide dos veces
      els.forEach((e) => e.classList.add('senala'));
      senalaReloj = setTimeout(() => els.forEach((e) => e.classList.remove('senala')), 4800);
    }

    /* La guía: 0 «todo lo que late…» (pasa al cerrar la primera hoja) → 1 «lo que ya viste…» (pasa al tocar otra cosa)
       → 2 «si te pierdes, toca el ?» (termina al tocarlo, con «Saltar» o a los 10 s) */
    function mostrarGuia(i) {
      clearTimeout(guiaReloj);
      guiaPaso = i;
      $('#guiaTexto').textContent = T.ayuda.guia[i];
      $('#guiaSaltar').textContent = T.ayuda.saltar;
      guiaEl.hidden = false;
      document.body.classList.add('con-guia');
      $('#pista').classList.add('oculta');
      boton.classList.toggle('late', i === 2);
      if (i === 2) guiaReloj = setTimeout(terminarGuia, 10000);
    }
    function terminarGuia() {
      clearTimeout(guiaReloj);
      guiaPaso = -1;
      guiaEl.hidden = true;
      document.body.classList.remove('con-guia');
      boton.classList.remove('late');
      if (!visto('guia')) { estado.vistos.push('guia'); guardar(); }
    }
    function alCerrarHoja() { if (guiaPaso === 0) mostrarGuia(1); }
    // «Al tocar la siguiente cosa»: cualquier cosa de la mesa (con click: la caja se abre al soltar el dedo, y el clic llega igual)
    $('#mesa').addEventListener('click', (e) => { if (guiaPaso === 1 && e.target.closest('button.obj')) mostrarGuia(2); }, true);

    /* Tips sueltos: tras 15 s sin tocar nada, una línea sobre algo que NO ha hecho; cada uno una sola vez (se anota en
       estado.vistos como «tip-…») y 45 s entre uno y otro. Nunca con una hoja o el panel abiertos, con la guía, girando la
       caja ni durante el brindis. */
    let quieta = performance.now(), ultimoTip = -Infinity, brindandoHasta = 0;
    ['pointerdown', 'click', 'keydown', 'wheel'].forEach((ev) => document.addEventListener(ev, () => { quieta = performance.now(); }, true));
    function siguienteTip() {
      const pend = [
        ['platos', !(estado.platos.el && estado.platos.ella)],
        ['velas', !estado.velas.every(Boolean)],
        ['tio', !estado.tio],
        ['caja', !visto('caja')],
        ['manivela', visto('caja') && !visto('manivela')],
        ['p24', !estado.p24],
        [p25Listo() ? 'p25_lista' : 'p25_espera', !estado.p25],
        ['brindis', REQUISITOS_BRINDIS.every(visto) && !visto('brindis')],
      ];
      const hay = pend.find(([id, falta]) => falta && !visto('tip-' + id));
      return hay && hay[0];
    }
    function mirarTips() {
      const t = performance.now();
      if (!T || !$('#mesa').classList.contains('servida') || document.hidden) return;
      if (t - quieta < TIP_QUIETA_MS || t - ultimoTip < TIP_ENTRE_MS || t < brindandoHasta) return;
      if (!$('#hoja').hidden || abierta() || guiaPaso >= 0 || gesto || $('#aviso').classList.contains('visible')) return;
      const id = siguienteTip();
      if (!id) return;
      estado.vistos.push('tip-' + id); guardar();
      ultimoTip = t;
      avisar(T.ayuda.tips[id]);
    }

    function iniciar() {
      boton.setAttribute('aria-label', T.ayuda.boton);
      if (!visto('guia')) mostrarGuia(0);
      setInterval(mirarTips, 1000);
    }

    boton.addEventListener('click', abrir);
    $('#ayudaCerrar').addEventListener('click', cerrar);
    $('#ayudaGuia').addEventListener('click', () => { cerrar(); mostrarGuia(0); });
    $('#guiaSaltar').addEventListener('click', terminarGuia);
    return {
      iniciar, abrir, cerrar, abierta, alCerrarHoja, brindando() { brindandoHasta = performance.now() + 4500; },
      get guiaPaso() { return guiaPaso; }, falta, siguienteTip,
    };
  })();
  // Para la prueba (?dev&tips=rapido): los tips a los 1,5 s de quieta y con 3 s entre uno y otro
  const TIP_QUIETA_MS = DEV && params.get('tips') === 'rapido' ? 1500 : 15000;
  const TIP_ENTRE_MS = DEV && params.get('tips') === 'rapido' ? 3000 : 45000;

  if (DEV) window.__npn = { get estado() { return estado; }, get T() { return T; }, caja: Caja, cancion: Cancion, get audio() { return Sonido.ctx && Sonido.ctx.state; }, reiniciar() { localStorage.removeItem(LS_ESTADO); location.reload(); }, ayuda: Ayuda };

  iniciar().catch((e) => { $('#claveMsg').textContent = 'Algo salió mal al poner la mesa.'; console.error(e); });
})();
