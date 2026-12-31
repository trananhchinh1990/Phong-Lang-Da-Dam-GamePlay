// What the game needs from the browser. crates/jx-webfs/src/web.rs calls these functions.
const jxHost = (() => {
  const STORE = 'jx:';
  let files = '';

  // ---- files -----------------------------------------------------------------------------
  function ask(method, url, body) {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url, false); // the game reads its files without waiting for a later frame
    return [xhr, () => { try { xhr.send(body); return xhr.status === 200; } catch { return false; } }];
  }
  function get(url) {
    // `?raw` puts one byte in front: without it the browser reads a file with a BOM as UTF-8.
    const [xhr, send] = ask('GET', url + '?raw');
    xhr.overrideMimeType('text/plain; charset=x-user-defined');
    if (!send()) return undefined;
    const text = xhr.responseText, bytes = new Uint8Array(text.length - 1);
    for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i + 1);
    return bytes;
  }
  function post(url, body) {
    const [xhr, send] = ask('POST', url, body);
    return send() ? xhr.responseText : undefined;
  }

  // ---- settings --------------------------------------------------------------------------
  const storageGet = key => { try { return localStorage.getItem(STORE + key) ?? undefined; } catch { return undefined; } };
  const storageSet = (key, text) => { try { localStorage.setItem(STORE + key, text); return true; } catch { return false; } };
  const storageRemove = key => { try { localStorage.removeItem(STORE + key); } catch {} };
  function storageList(dir) {
    const start = `${STORE}${dir}/`, names = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key.startsWith(start) && !key.slice(start.length).includes('/')) names.push(key.slice(start.length));
      }
    } catch {}
    return names.join('\n');
  }

  // ---- connection ------------------------------------------------------------------------
  let socket = null, lines = [], next = 0;
  function netClose() {
    if (socket) { socket.onmessage = socket.onclose = null; socket.close(); socket = null; }
    lines = []; next = 0;
  }
  function netOpen(address) {
    netClose();
    let opened = false;
    const mine = socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?to=${encodeURIComponent(address)}`);
    mine.onmessage = event => {
      opened = true;
      for (const line of event.data.split('\n')) if (line) lines.push(line);
    };
    mine.onclose = () => { lines.push(opened ? '\u0001closed' : '\u0001failed'); socket = null; };
  }
  const netSend = line => socket?.readyState === 1 ? (socket.send(line), true) : false;
  function netTake() {
    if (next < lines.length) return lines[next++];
    lines = []; next = 0;
    return undefined;
  }

  // ---- sound -----------------------------------------------------------------------------
  let audio = null, sfxGain, musicGain = 0, soundGain = 0, music = null, musicVolume = 1;
  const sounds = new Map(), playing = [];
  function context() {
    if (!audio) {
      audio = new AudioContext();
      sfxGain = audio.createGain();
      sfxGain.gain.value = soundGain;
      sfxGain.connect(audio.destination);
    }
    return audio;
  }
  function wake() {
    if (audio?.state === 'suspended') audio.resume();
    if (music?.paused) music.play().catch(() => {});
  }
  for (const name of ['pointerdown', 'keydown']) addEventListener(name, wake, true);
  function audioGains(m, s) {
    [musicGain, soundGain] = [m, s];
    if (audio) sfxGain.gain.value = s;
    if (music) music.volume = Math.min(1, m * musicVolume);
  }
  function musicStop() { if (music) { music.pause(); music.removeAttribute('src'); music = null; } }
  function musicPlay(url, volume, looping) {
    musicStop();
    music = new Audio(url);
    [music.loop, musicVolume] = [looping, volume];
    music.volume = Math.min(1, musicGain * volume);
    music.play().catch(() => {}); // a browser waits for the first click
  }
  function sfxAdd(key, samples) {
    if (samples.length < 2) { sounds.set(key, null); return; }
    const frames = samples.length >> 1, buffer = context().createBuffer(2, frames, 44100);
    const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
    for (let i = 0; i < frames; i++) { left[i] = samples[2 * i]; right[i] = samples[2 * i + 1]; }
    sounds.set(key, buffer);
  }
  function sfxPlay(key, volume, tag) {
    const buffer = sounds.get(key);
    if (!buffer || context().state !== 'running') return;
    if (tag && playing.some(voice => voice.tag === tag)) return;
    if (playing.length >= 16) playing[0].node.stop(), playing.shift();
    const node = audio.createBufferSource(), gain = audio.createGain(), voice = { node, tag };
    node.buffer = buffer;
    gain.gain.value = volume;
    node.connect(gain).connect(sfxGain);
    node.onended = () => { const at = playing.indexOf(voice); if (at >= 0) playing.splice(at, 1); };
    playing.push(voice);
    node.start();
  }
  function sfxStop(tag) {
    for (const voice of playing.filter(voice => voice.tag === tag)) {
      playing.splice(playing.indexOf(voice), 1);
      voice.node.stop();
    }
  }

  // ---- controller ------------------------------------------------------------------------
  let mouseMoved = 0, spot = null, pointer = null, clicks = 0, padHeld = 0, padKnown = false;
  addEventListener('pointermove', event => { if (event.isTrusted) mouseMoved = 1; }, true);
  function firstPad() {
    for (const pad of navigator.getGamepads?.() ?? []) if (pad?.connected && pad.axes.length >= 2) return pad;
    return null;
  }
  const bitsOf = pad => pad.buttons.reduce((all, button, i) => all | (button.pressed || button.value > .4 ? 1 << i : 0), 0);
  function padRead() {
    const pad = firstPad();
    if (!pad || !document.hasFocus()) return new Float32Array(0);
    const moved = mouseMoved, axis = i => pad.axes[i] ?? 0;
    mouseMoved = 0;
    return new Float32Array([axis(0), axis(1), axis(2), axis(3), bitsOf(pad), moved]);
  }
  // The game gets the same events as from a mouse.
  function mouse(type, button) {
    const canvas = document.getElementById('game');
    canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, view: window, pointerId: 1, isPrimary: true,
      pointerType: 'mouse', clientX: spot.x, clientY: spot.y, button, buttons: clicks }));
  }
  function padPointer(dx, dy, buttons, shown) {
    if (!pointer) {
      pointer = document.createElement('div');
      pointer.id = 'padPointer';
      pointer.innerHTML = '<svg width="26" height="30" viewBox="0 0 26 30"><path d="M2 2 L2 24 L8 18.5 L12 28 L16.5 26 L12.5 17 L20.5 17 Z" fill="#ffe9a8" stroke="#3a2408" stroke-width="2" stroke-linejoin="round"/></svg>';
      document.body.append(pointer);
    }
    pointer.classList.toggle('gone', !shown);
    spot ??= { x: innerWidth / 2, y: innerHeight / 2 };
    const before = clicks;
    if (shown) {
      const x = Math.min(innerWidth - 2, Math.max(1, spot.x + dx)), y = Math.min(innerHeight - 2, Math.max(1, spot.y + dy));
      const first = !pointer.dataset.shown;
      pointer.dataset.shown = '1';
      if (first || x !== spot.x || y !== spot.y) { spot = { x, y }; mouse('pointermove', -1); }
      pointer.style.transform = `translate(${spot.x}px,${spot.y}px)`;
    } else delete pointer.dataset.shown;
    for (const [bit, button] of [[1, 0], [2, 2]]) {
      if ((buttons ^ before) & bit) { clicks = clicks & ~bit | buttons & bit; mouse(buttons & bit ? 'pointerdown' : 'pointerup', button); }
    }
  }
  const HELP = [['Đi, chạy', 'Cần trái', '[W][A][S][D] hoặc ← ↑ → ↓'], ['Đánh quái gần nhất (giữ)', '{X}', '[J] hoặc [F]'], ['Chiêu tay phải (giữ)', '{Y}', '[K] hoặc [T]'],
    ['Nói chuyện, nhặt đồ, mở rương', '{A}', '[L] hoặc [Y]'], ['Khinh công', '{B}', '[Space]'], ['Chọn câu trả lời', '↑ ↓ và {A}', '[W][S] rồi [L], hoặc ↑ ↓ rồi [Enter]'],
    ['Đóng cửa sổ', '{B}', '[Esc]'], ['Dùng chiêu 1–4, 5–8', '{LB}, {RB} + {A}{B}{X}{Y}', ''], ['Chọn chiêu tay phải', '', '[Q][E][Z][X][C][U][I][O][N]'],
    ['Uống thuốc', 'Phím ← ↑ → (ô 1, 2, 3)', '[1] đến [9]'], ['Ngồi thiền', 'Phím ↓', '[V]'], ['Hành trang, nhân vật', '{LB} + ←, ↑', '[F4], [F3]'],
    ['Kỹ năng, nhiệm vụ', '{LB} + →, ↓', '[F5], [F12]'], ['Lên, xuống ngựa', '{LT}', '[M]'], ['Tự động đánh', '{RT}', ''],
    ['Con trỏ chuột', 'Cần phải, {A} trái, {X} phải', 'Chuột'], ['Bản đồ', '{VIEW}', '[Tab]'], ['Menu', '{MENU}', '[Esc]'], ['Bảng này', 'Giữ {VIEW}', '[F1]']];
  const XBOX = { A: 'A', B: 'B', X: 'X', Y: 'Y', LB: 'LB', RB: 'RB', LT: 'LT', RT: 'RT', VIEW: 'View', MENU: 'Menu' };
  const SONY = { A: '✕', B: '○', X: '□', Y: '△', LB: 'L1', RB: 'R1', LT: 'L2', RT: 'R2', VIEW: 'Share', MENU: 'Options' };
  function padHelp() {
    const open = document.getElementById('padHelp');
    if (open) { open.remove(); return; }
    const names = /054c|dual|playstation|sony/i.test(firstPad()?.id ?? '') ? SONY : XBOX;
    const panel = document.createElement('div');
    panel.id = 'padHelp';
    const keys = text => text.replace(/\{(\w+)\}/g, (_, k) => `<kbd>${names[k]}</kbd>`).replace(/\[(\w+)\]/g, '<kbd>$1</kbd>');
    panel.innerHTML = '<table><thead><tr><th></th><th>Tay cầm</th><th>Bàn phím</th></tr></thead><tbody>' +
      HELP.map(([what, pad, board]) => `<tr><th>${what}</th><td>${keys(pad)}</td><td>${keys(board)}</td></tr>`).join('') + '</tbody></table>';
    panel.onclick = () => panel.remove();
    document.body.append(panel);
  }
  function toast(text) {
    const note = document.createElement('div');
    note.id = 'padNote';
    note.textContent = text;
    document.body.append(note);
    setTimeout(() => note.remove(), 6000);
  }
  addEventListener('keydown', event => {
    if (event.key === 'F1') { event.preventDefault(); event.stopPropagation(); padHelp(); }
    else if (event.key === 'Escape' && document.getElementById('padHelp')) { event.stopPropagation(); padHelp(); }
  }, true);
  // Before the game starts nothing else reads the controller.
  (function look() {
    const pad = firstPad();
    if (pad && !padKnown) {
      padKnown = true;
      toast('Đã nhận tay cầm. Giữ nút ' + (/054c|dual|playstation|sony/i.test(pad.id) ? 'Share' : 'View') + ' để xem các nút.');
    } else if (!pad) padKnown = false;
    const now = pad ? bitsOf(pad) : 0, hit = now & ~padHeld, help = document.getElementById('padHelp');
    padHeld = now;
    if (help && hit & 0b11) help.remove();
    else if (hit & 1) {
      const start = document.getElementById('play');
      if (start?.offsetParent) start.click();
    }
    requestAnimationFrame(look);
  })();

  // ---- page ------------------------------------------------------------------------------
  const by = id => document.getElementById(id);
  function say(text, percent) {
    by('say').textContent = text;
    if (percent !== undefined) by('fill').style.width = percent + '%';
  }
  function fatal(text) {
    by('load').classList.remove('gone');
    say('Game không chạy được: ' + text + '\nTải lại trang để thử lại.', 0);
  }
  function gameReady() { by('load').classList.add('gone'); by('game').focus(); }
  addEventListener('contextmenu', event => event.preventDefault());
  async function prepare() {
    const answer = await fetch('list');
    if (!answer.ok) throw new Error('không đọc được danh sách dữ liệu');
    files = await answer.text();
  }
  function list() { const all = files; files = ''; return all; }
  const localSeconds = () => { const now = new Date(); return now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds(); };

  return { get, post, list, prepare, storageGet, storageSet, storageRemove, storageList, netOpen, netClose, netSend, netTake,
    musicPlay, musicStop, sfxHas: key => sounds.has(key), sfxAdd, sfxPlay, sfxStop, audioGains,
    padRead, padPointer, padHelp, localSeconds, gameReady, fatal, say };
})();

// The part for the folder that needs no host: `index.html` gives the game its data.
Object.assign(jxHost, (() => {
  const { say, fatal, musicPlay } = jxHost;

  // ---- Lua: its errors are an exception that only `luaTry` catches ----------------------
  const STOP = { lua: true };
  function luaThrow() { throw STOP; }
  function luaTry(f, state, data) {
    try { wasm_bindgen.lua_run(f, state, data); return false; }
    catch (error) { if (error !== STOP) throw error; return true; }
  }

  // ---- music -----------------------------------------------------------------------------
  let song = '';
  function musicPlayBytes(bytes, volume, looping) {
    if (song) URL.revokeObjectURL(song);
    song = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
    musicPlay(song, volume, looping);
  }

  // ---- data ------------------------------------------------------------------------------
  // The scripts are read as windows-1252, so each byte is one character.
  const back = new Map([...new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 256 }, (_, i) => i))]
    .map((char, i) => [char.charCodeAt(0), i]).filter(([code, i]) => code !== i));
  function bytesOf(text) {
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      bytes[i] = code < 256 ? code : back.get(code);
    }
    return bytes;
  }
  let part = null;
  window.jxPart = (name, text) => { part = text; };
  function load(name, onBytes) {
    // The page with a login reads its own locked files.
    if (window.jxFile) return window.jxFile(name, onBytes);
    return new Promise((done, failed) => {
      const tag = document.createElement('script');
      tag.charset = 'windows-1252';
      tag.src = 'data/' + name;
      tag.onload = () => { tag.remove(); const text = part; part = null; done(bytesOf(text)); };
      tag.onerror = () => failed(new Error(`thiếu file data/${name}`));
      document.head.append(tag);
    });
  }
  const unzip = bytes => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();

  async function start(parts) {
    const all = parts.reduce((sum, [, , size]) => sum + size, 0);
    const mb = bytes => Math.round(bytes / 1e6);
    const began = performance.now();
    let got = 0, last = '';
    // The part of the current file that is here already counts too.
    const show = (now = 0) => {
      const here = Math.min(got + now, all), share = here / all;
      let text = `${window.jxFile ? 'Đang tải' : 'Đang mở'} dữ liệu game: ${Math.floor(100 * share)}% (${mb(here)} / ${mb(all)} MB)`;
      const seconds = (performance.now() - began) / 1000, left = seconds / share - seconds;
      if (window.jxFile && seconds > 4 && left > 4) {
        text += left < 60 ? `\nCòn khoảng ${Math.ceil(left / 5) * 5} giây` : `\nCòn khoảng ${Math.ceil(left / 60)} phút`;
      }
      if (text !== last) say(last = text, 100 * share);
    };
    try {
      for (const [name, kind, size] of parts) {
        show();
        const bytes = await load(name, show);
        if (kind === 'wasm') { say(last = 'Đang chuẩn bị bộ máy game…'); await wasm_bindgen({ module_or_path: await unzip(bytes) }); }
        else wasm_bindgen.mount(kind === 'gzip' ? new Uint8Array(await unzip(bytes)) : bytes);
        got += size;
      }
    } catch (error) { fatal(String(error.message ?? error)); return; }
    say('Đã tải xong 100%. Chọn phiên bản để chơi.', 100);
    document.getElementById('menu').classList.remove('gone');
    document.getElementById('play').focus();
  }

  // 'net': lọc làm nét khung cảnh; chữ và giao diện giữ nguyên.
  function play(look) {
    wasm_bindgen.set_sharpen((look ?? window.jxLook) === 'net');
    document.getElementById('menu').classList.add('gone');
    // The game gives no numbers here, so the bar only shows that it works.
    document.getElementById('bar').classList.add('busy');
    say('Đang dựng Ba Lăng Huyện và Thiếu Lâm, chờ vài giây…', 0);
    // Let the page draw the text first.
    setTimeout(() => {
      try { wasm_bindgen.play(); }
      catch (error) { if (!String(error).includes('Using exceptions for control flow')) fatal(String(error)); }
    }, 80);
  }

  const save = () => { try { wasm_bindgen.save(); } catch {} };
  addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });

  // ---- characters as a file --------------------------------------------------------------
  const KEEP = 'jx:nhan-vat/';
  function exportSaves() {
    const all = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key.startsWith(KEEP)) all[key] = localStorage.getItem(key);
    }
    if (!Object.keys(all).some(key => key.includes('/roles/'))) { say('Chưa có nhân vật nào để sao lưu.'); return; }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(all)], { type: 'application/json' }));
    link.download = 'nhan-vat-phong-lang-da-dam.json';
    link.click();
    say('Đã lưu nhân vật ra file.');
  }
  async function importSaves(file) {
    try {
      const all = Object.entries(JSON.parse(await file.text()));
      if (!all.length || !all.every(([key, text]) => key.startsWith(KEEP) && typeof text === 'string')) throw 0;
      for (const key of Object.keys(localStorage)) if (key.startsWith(KEEP)) localStorage.removeItem(key);
      for (const [key, text] of all) localStorage.setItem(key, text);
      say('Đã nạp nhân vật. Chọn phiên bản để chơi tiếp.');
    } catch { say('File này không phải file nhân vật của game.'); }
  }

  return { luaThrow, luaTry, musicPlayBytes, start, play, exportSaves, importSaves };
})());
