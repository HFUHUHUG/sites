// Shared: asks the user for config.json once, keeps it in localStorage, returns a Supabase client.
(function () {
  const KEY = 'lore-suite-config';

  function overlay(onLoaded, errorMsg) {
    const el = document.createElement('div');
    el.id = 'cfg-overlay';
    el.innerHTML = `
      <div class="cfg-box">
        <h2>🔑 Load your credentials</h2>
        <p>Pick or drop your <code>config.json</code> file (Supabase URL + anon key).</p>
        <label class="cfg-drop">
          <input type="file" accept=".json,application/json" hidden>
          <span>Click or drop config.json here</span>
        </label>
        ${errorMsg ? `<p class="cfg-err">${errorMsg}</p>` : ''}
      </div>`;
    const style = document.createElement('style');
    style.textContent = `
      #cfg-overlay{position:fixed;inset:0;background:rgba(10,6,4,.92);display:grid;place-items:center;z-index:9999;font-family:Georgia,serif;color:#f3e6cc}
      .cfg-box{background:#2a1c14;border:2px solid #a07a3c;border-radius:12px;padding:32px;max-width:420px;text-align:center;box-shadow:0 20px 60px #000}
      .cfg-drop{display:block;margin-top:16px;padding:28px;border:2px dashed #a07a3c;border-radius:8px;cursor:pointer;transition:.2s}
      .cfg-drop:hover,.cfg-drop.over{background:#3b281b}
      .cfg-err{color:#ff8a7a} code{color:#e0b867}`;
    document.head.appendChild(style);
    document.body.appendChild(el);
    const input = el.querySelector('input');
    const drop = el.querySelector('.cfg-drop');
    const read = (file) => file.text().then((t) => {
      try {
        const cfg = JSON.parse(t);
        if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) throw new Error('Missing supabaseUrl or supabaseAnonKey');
        if (/service_role/.test(atob((cfg.supabaseAnonKey.split('.')[1] || '').replace(/-/g, '+').replace(/_/g, '/')) || ''))
          throw new Error('That is a service_role key — use the anon/public key instead.');
        localStorage.setItem(KEY, JSON.stringify(cfg));
        el.remove();
        onLoaded(cfg);
      } catch (e) { el.remove(); overlay(onLoaded, 'Invalid file: ' + e.message); }
    });
    input.onchange = () => input.files[0] && read(input.files[0]);
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = (e) => { e.preventDefault(); e.dataTransfer.files[0] && read(e.dataTransfer.files[0]); };
  }

  window.LoreConfig = {
    load() {
      return new Promise((resolve) => {
        const done = (cfg) => resolve({ cfg, db: window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey) });
        const saved = localStorage.getItem(KEY);
        if (saved) { try { return done(JSON.parse(saved)); } catch {} }
        overlay(done);
      });
    },
    forget() { localStorage.removeItem(KEY); location.reload(); },
  };
})();
