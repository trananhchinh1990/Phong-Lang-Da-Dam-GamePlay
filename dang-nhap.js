(() => {
  const at = id => document.getElementById(id);
  let button = document.querySelector('#login button');
  let label = button.textContent;
  const note = text => { at('note').textContent = text; };
  if (location.protocol === 'file:') note('Trang này chỉ chạy khi đã đưa lên web.');

  async function run(script) {
    const tag = document.createElement('script');
    tag.textContent = new TextDecoder().decode(script);
    document.head.append(tag);
  }

  at('login').addEventListener('submit', async event => {
    event.preventDefault();
    const buttons = [...document.querySelectorAll('#login button')];
    if (buttons.some(b => b.disabled)) return;
    // Enter trong ô mật khẩu tính là nút đầu (Nguyên bản).
    button = event.submitter ?? buttons[0];
    label = button.textContent;
    const look = button.value;
    const busy = on => buttons.forEach(b => { b.disabled = on; });
    busy(true);
    note('');
    button.textContent = 'Đang mở khóa…';
    let fileKey;
    try { fileKey = await jxLock.open(at('user').value, at('pass').value, jxKey); }
    catch {
      note('Sai tài khoản hoặc mật khẩu.');
      button.textContent = label;
      busy(false);
      at('pass').select();
      return;
    }
    try {
      const key = await crypto.subtle.importKey('raw', fileKey, 'AES-GCM', false, ['decrypt']);
      // Each file is its iv and then the locked bytes. Its name is part of the lock.
      window.jxFile = async (name, onBytes) => {
        const reply = await fetch('data/' + jxNames[name]);
        if (!reply.ok) throw new Error(`Không tải được dữ liệu (lỗi ${reply.status}). Tải lại trang để thử lại.`);
        const chunks = [], reader = reply.body.getReader();
        for (let size = 0; ;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          onBytes?.(size += value.length);
        }
        const all = await new Blob(chunks).arrayBuffer();
        return new Uint8Array(await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: new Uint8Array(all, 0, 12), additionalData: new TextEncoder().encode(name) },
          key, new Uint8Array(all, 12)));
      };
      // Cả hai nút dùng bộ máy game trong net/ (mã chương trình, không khóa) trên cùng dữ liệu đã khóa;
      // chỉ khác nhau ở bộ lọc làm nét.
      {
        const locked = window.jxFile;
        const plain = { 'host.js': 'net/host.js', 'client.js': 'net/client.js', 'game.js': 'net/game.bin' };
        window.jxFile = async (name, onBytes) => {
          if (!plain[name]) return locked(name, onBytes);
          const reply = await fetch(plain[name]);
          if (!reply.ok) throw new Error(`Không tải được dữ liệu (lỗi ${reply.status}). Tải lại trang để thử lại.`);
          const all = new Uint8Array(await reply.arrayBuffer());
          onBytes?.(all.length);
          return all;
        };
        window.jxLook = look;
      }
      const page = JSON.parse(new TextDecoder().decode(await window.jxFile('page')));
      const [host, client] = [await window.jxFile('host.js'), await window.jxFile('client.js')];
      page.parts.forEach(p => { if (p[0] === 'game.js') p[2] = 13502501; });
      document.title = page.title;
      document.querySelector('style').textContent = page.style;
      document.body.innerHTML = page.body;
      await run(host);
      await run(client);
      // `jxHost` is a constant of the page and not a property of the window.
      jxHost.start(page.parts);
    } catch (error) {
      if (at('note')) { note(String(error.message ?? error)); button.textContent = label; busy(false); }
      else throw error;
    }
  });
})();
