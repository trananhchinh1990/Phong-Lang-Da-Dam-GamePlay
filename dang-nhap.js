(() => {
  const at = id => document.getElementById(id);
  const button = document.querySelector('#login button');
  const note = text => { at('note').textContent = text; };
  if (location.protocol === 'file:') note('Trang này chỉ chạy khi đã đưa lên web.');

  async function run(script) {
    const tag = document.createElement('script');
    tag.textContent = new TextDecoder().decode(script);
    document.head.append(tag);
  }

  at('login').addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    note('');
    let fileKey;
    try { fileKey = await jxLock.open(at('user').value, at('pass').value, jxKey); }
    catch {
      note('Sai tài khoản hoặc mật khẩu.');
      button.disabled = false;
      at('pass').select();
      return;
    }
    try {
      const key = await crypto.subtle.importKey('raw', fileKey, 'AES-GCM', false, ['decrypt']);
      // Each file is its iv and then the locked bytes. Its name is part of the lock.
      window.jxFile = async name => {
        const reply = await fetch('data/' + jxNames[name]);
        if (!reply.ok) throw new Error(`Không tải được dữ liệu (lỗi ${reply.status}). Tải lại trang để thử lại.`);
        const all = await reply.arrayBuffer();
        return new Uint8Array(await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: new Uint8Array(all, 0, 12), additionalData: new TextEncoder().encode(name) },
          key, new Uint8Array(all, 12)));
      };
      const page = JSON.parse(new TextDecoder().decode(await window.jxFile('page')));
      const [host, client] = [await window.jxFile('host.js'), await window.jxFile('client.js')];
      document.title = page.title;
      document.querySelector('style').textContent = page.style;
      document.body.innerHTML = page.body;
      await run(host);
      await run(client);
      // `jxHost` is a constant of the page and not a property of the window.
      jxHost.start(page.parts);
    } catch (error) {
      if (at('note')) { note(String(error.message ?? error)); button.disabled = false; }
      else throw error;
    }
  });
})();
