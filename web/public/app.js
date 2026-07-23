/**
 * SPA Frontend Script for MC Bot Dashboard
 */

const App = {
  activeSection: 'overview',
  config: null,
  botStatus: { running: false, phase: 'offline' },
  autoscroll: true,
  logFilter: 'ALL',

  init() {
    this.setupNavigation();
    this.setupMobileMenu();
    this.loadConfig();
    this.startStatusPolling();
    this.connectLogSSE();
    this.showToast('Dashboard diinisialisasi', 'info');
  },

  // ─── NAVIGATION ────────────────────────────────────────────────────────────
  setupNavigation() {
    const navItems = document.querySelectorAll('.nav-item');
    navItems.forEach(item => {
      item.addEventListener('click', (e) => {
        e.preventDefault();
        const sectionId = item.getAttribute('data-section');
        this.switchSection(sectionId);
        
        // Close sidebar on mobile
        document.getElementById('sidebar').classList.remove('open');
      });
    });
  },

  switchSection(sectionId) {
    this.activeSection = sectionId;

    // Update active nav item
    document.querySelectorAll('.nav-item').forEach(item => {
      if (item.getAttribute('data-section') === sectionId) {
        item.classList.add('active');
      } else {
        item.classList.remove('active');
      }
    });

    // Update visible section
    document.querySelectorAll('.section').forEach(sec => {
      if (sec.id === `section-${sectionId}`) {
        sec.classList.add('active');
      } else {
        sec.classList.remove('active');
      }
    });

    // Update header title
    const titleMap = {
      overview: 'Overview',
      features: 'Fitur Bot',
      inventory: 'Isi Tas (Inventory)',
      config: 'Konfigurasi Bot',
      pricing: 'Harga Item',
      logs: 'Live Logs'
    };
    document.getElementById('page-title').innerText = titleMap[sectionId] || 'Dashboard';
  },

  setupMobileMenu() {
    const menuBtn = document.getElementById('menu-btn');
    const sidebar = document.getElementById('sidebar');
    menuBtn.addEventListener('click', () => {
      sidebar.classList.toggle('open');
    });
  },

  // ─── TOASTS ────────────────────────────────────────────────────────────────
  showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    
    let icon = 'ℹ️';
    if (type === 'success') icon = '✅';
    if (type === 'error') icon = '❌';

    toast.innerHTML = `<span>${icon}</span> <span>${message}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(20px)';
      setTimeout(() => toast.remove(), 300);
    }, 3000);
  },

  // ─── BOT API CALLS ─────────────────────────────────────────────────────────
  async startBot() {
    this.updateLastAction('Memulai bot...');
    try {
      const res = await fetch('/api/start', { method: 'POST' });
      const data = await res.json();
      if (data.ok) {
        this.showToast('Bot berhasil dinyalakan', 'success');
      } else {
        this.showToast(`Gagal menyalakan bot: ${data.error}`, 'error');
      }
    } catch (e) {
      this.showToast('Koneksi backend error', 'error');
    }
  },

  async stopBot() {
    this.updateLastAction('Menghentikan bot...');
    try {
      const res = await fetch('/api/stop', { method: 'POST' });
      const data = await res.json();
      if (data.ok) {
        this.showToast('Bot berhasil dihentikan', 'success');
      } else {
        this.showToast(`Gagal menghentikan bot: ${data.error}`, 'error');
      }
    } catch (e) {
      this.showToast('Koneksi backend error', 'error');
    }
  },

  async restartBot() {
    this.updateLastAction('Merestart bot...');
    try {
      const res = await fetch('/api/restart', { method: 'POST' });
      const data = await res.json();
      if (data.ok) {
        this.showToast('Bot berhasil direstart', 'success');
      } else {
        this.showToast(`Gagal merestart bot: ${data.error}`, 'error');
      }
    } catch (e) {
      this.showToast('Koneksi backend error', 'error');
    }
  },

  updateLastAction(text) {
    document.getElementById('last-action').innerText = `[Aksi] ${text} (${new Date().toLocaleTimeString()})`;
  },

  // ─── POLLING & LIVE STATUS ─────────────────────────────────────────────────
  startStatusPolling() {
    const poll = async () => {
      try {
        const res = await fetch('/api/status');
        const data = await res.json();
        this.botStatus = data;
        this.renderStatus();
        
        // Update connection indicator
        document.getElementById('conn-dot').className = 'conn-dot live';
        document.getElementById('conn-text').innerText = 'Connected';
      } catch (e) {
        document.getElementById('conn-dot').className = 'conn-dot';
        document.getElementById('conn-text').innerText = 'Offline';
        this.renderOfflineStatus();
      }
      setTimeout(poll, 1500);
    };
    poll();
  },

  renderStatus() {
    const sText = document.getElementById('sidebar-status-text');
    const sDot = document.getElementById('sidebar-dot');
    const phVal = document.getElementById('bot-phase');
    const userVal = document.getElementById('bot-username');
    
    // Status text & dot
    if (this.botStatus.running) {
      sText.innerText = 'Online';
      sDot.className = 'badge-dot online';
      phVal.innerText = this.botStatus.phase.toUpperCase();
      phVal.style.color = 'var(--accent)';
      userVal.innerText = this.botStatus.username || 'Connecting...';
    } else {
      sText.innerText = 'Offline';
      sDot.className = 'badge-dot danger';
      phVal.innerText = 'STOPPED';
      phVal.style.color = 'var(--danger)';
      userVal.innerText = 'Bot is stopped';
    }

    // Health UI
    const hVal = document.getElementById('bot-health');
    const hBar = document.getElementById('health-bar');
    if (this.botStatus.running && this.botStatus.health !== null) {
      hVal.innerText = `${Math.round(this.botStatus.health)}/20 HP`;
      hBar.style.width = `${(this.botStatus.health / 20) * 100}%`;
    } else {
      hVal.innerText = '--';
      hBar.style.width = '0%';
    }

    // Progress OneBlock UI
    const pVal = document.getElementById('bot-progress');
    const pBar = document.getElementById('progress-bar');
    if (this.botStatus.running && this.botStatus.progress) {
      const pct = this.botStatus.progress.percent || 0;
      pVal.innerText = `${pct}% (${this.botStatus.progress.broken}/${this.botStatus.progress.total})`;
      pBar.style.width = `${pct}%`;
    } else {
      pVal.innerText = '--';
      pBar.style.width = '0%';
    }

    // Inventory UI
    const invVal = document.getElementById('bot-inv');
    const invBar = document.getElementById('inv-bar');
    if (this.botStatus.running && this.botStatus.inventory) {
      const pct = this.botStatus.inventory.percent || 0;
      invVal.innerText = `${pct.toFixed(1)}% (${this.botStatus.inventory.used}/36 Slots)`;
      invBar.style.width = `${pct}%`;
      this.renderInventory();
    } else {
      invVal.innerText = '--';
      invBar.style.width = '0%';
      this.renderOfflineInventory();
    }
  },

  renderOfflineStatus() {
    document.getElementById('sidebar-status-text').innerText = 'Offline';
    document.getElementById('sidebar-dot').className = 'badge-dot danger';
    document.getElementById('bot-phase').innerText = 'STOPPED';
    document.getElementById('bot-phase').style.color = 'var(--danger)';
    document.getElementById('bot-username').innerText = 'Server disconnected';
    document.getElementById('bot-health').innerText = '--';
    document.getElementById('health-bar').style.width = '0%';
    document.getElementById('bot-progress').innerText = '--';
    document.getElementById('progress-bar').style.width = '0%';
    document.getElementById('bot-inv').innerText = '--';
    document.getElementById('inv-bar').style.width = '0%';
    this.renderOfflineInventory();
  },

  // ─── CONFIGURATION MANAGER ─────────────────────────────────────────────────
  async loadConfig() {
    try {
      const res = await fetch('/api/config');
      this.config = await res.json();
      this.renderConfigForm();
      this.renderFeaturesGrid();
      this.renderPricingTable();
    } catch (e) {
      this.showToast('Gagal memuat config.json', 'error');
    }
  },

  renderConfigForm() {
    if (!this.config) return;
    document.getElementById('cfg-host').value = this.config.server.host;
    document.getElementById('cfg-port').value = this.config.server.port;
    document.getElementById('cfg-username').value = this.config.server.username;
    document.getElementById('cfg-owner').value = this.config.server.ownerUsername || '';
    document.getElementById('cfg-password').value = this.config.authSystem.password || '';
    document.getElementById('cfg-login-cmd').value = this.config.authSystem.loginCommand || '';
    document.getElementById('cfg-inv-threshold').value = this.config.strategy.inventoryFullnessThresholdPercent;
    document.getElementById('cfg-min-delay').value = this.config.strategy.minMiningDelayMs || 120;
    document.getElementById('cfg-max-delay').value = this.config.strategy.maxMiningDelayMs || 320;
    document.getElementById('cfg-ob-x').value = this.config.oneblock.x;
    document.getElementById('cfg-ob-y').value = this.config.oneblock.y;
    document.getElementById('cfg-ob-z').value = this.config.oneblock.z;
    document.getElementById('cfg-chest-x').value = this.config.chest.x;
    document.getElementById('cfg-chest-y').value = this.config.chest.y;
    document.getElementById('cfg-chest-z').value = this.config.chest.z;
    document.getElementById('cfg-join-cmd').value = this.config.subserver.joinCommand || '';
    document.getElementById('cfg-join-delay').value = this.config.subserver.delayAfterLoginMs || 3000;
  },

  async saveConfig() {
    if (!this.config) return;
    this.config.server.host = document.getElementById('cfg-host').value;
    this.config.server.port = parseInt(document.getElementById('cfg-port').value, 10);
    this.config.server.username = document.getElementById('cfg-username').value;
    this.config.server.ownerUsername = document.getElementById('cfg-owner').value;
    this.config.authSystem.password = document.getElementById('cfg-password').value;
    this.config.authSystem.loginCommand = document.getElementById('cfg-login-cmd').value;
    this.config.strategy.inventoryFullnessThresholdPercent = parseInt(document.getElementById('cfg-inv-threshold').value, 10);
    this.config.strategy.minMiningDelayMs = parseInt(document.getElementById('cfg-min-delay').value, 10);
    this.config.strategy.maxMiningDelayMs = parseInt(document.getElementById('cfg-max-delay').value, 10);
    this.config.oneblock.x = parseFloat(document.getElementById('cfg-ob-x').value);
    this.config.oneblock.y = parseFloat(document.getElementById('cfg-ob-y').value);
    this.config.oneblock.z = parseFloat(document.getElementById('cfg-ob-z').value);
    this.config.chest.x = parseFloat(document.getElementById('cfg-chest-x').value);
    this.config.chest.y = parseFloat(document.getElementById('cfg-chest-y').value);
    this.config.chest.z = parseFloat(document.getElementById('cfg-chest-z').value);
    this.config.subserver.joinCommand = document.getElementById('cfg-join-cmd').value;
    this.config.subserver.delayAfterLoginMs = parseInt(document.getElementById('cfg-join-delay').value, 10);

    await this.postConfig();
  },

  async saveConfigAndRestart() {
    await this.saveConfig();
    await this.restartBot();
  },

  async autoDetectCoordinates() {
    this.showToast('Mendeteksi koordinat pulau dari bot...', 'info');
    try {
      const res = await fetch('/api/detect-coordinates');
      const data = await res.json();
      
      if (data.oneblock) {
        document.getElementById('cfg-ob-x').value = data.oneblock.x;
        document.getElementById('cfg-ob-y').value = data.oneblock.y;
        document.getElementById('cfg-ob-z').value = data.oneblock.z;
      }
      
      if (data.chest) {
        document.getElementById('cfg-chest-x').value = data.chest.x;
        document.getElementById('cfg-chest-y').value = data.chest.y;
        document.getElementById('cfg-chest-z').value = data.chest.z;
      }
      
      this.showToast('Koordinat berhasil dideteksi dan dimasukkan ke form!', 'success');
    } catch (e) {
      this.showToast('Gagal mendeteksi: pastikan bot sedang online di pulau', 'error');
    }
  },

  async postConfig() {
    try {
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.config)
      });
      const data = await res.json();
      if (data.ok) {
        this.showToast('Config berhasil disimpan', 'success');
      } else {
        this.showToast(`Gagal menyimpan config: ${data.error}`, 'error');
      }
    } catch (e) {
      this.showToast('Gagal terhubung ke server', 'error');
    }
  },

  // ─── FEATURES TOGGLE ───────────────────────────────────────────────────────
  renderFeaturesGrid() {
    const grid = document.getElementById('features-grid');
    if (!this.config) return;
    grid.innerHTML = '';

    const features = [
      { key: 'authSystem.autoLogin', name: 'Auto Login', desc: 'Melakukan registrasi/login otomatis saat bot terhubung.' },
      { key: 'subserver.autoJoin', name: 'Auto Join Subserver', desc: 'Otomatis mengirim command subserver selector (/oneblock).' },
      { key: 'chest.enabled', name: 'Auto Chest Storage', desc: 'Memasukkan item ke dalam chest saat tas penuh.' },
      { key: 'strategy.randomMiningDelay', name: 'Random Delay Mining', desc: 'Mengacak delay hancurkan block agar bot terlihat natural (anti-ban).' },
      { key: 'strategy.autoBreak', name: 'Auto Break Blocks (Mining)', desc: 'Menambang/menghancurkan OneBlock atau generator batu secara otomatis.' },
      { key: 'strategy.autoCollect', name: 'Auto Collect Items', desc: 'Mendekati dan memungut drop item di tanah secara otomatis.' },
      { key: 'strategy.autoEat', name: 'Auto Eat Food', desc: 'Otomatis memakan makanan di tas saat tingkat kelaparan bot turun.' },
      { key: 'strategy.autoCombat', name: 'Auto Kill Mobs (Combat)', desc: 'Menyerang dan membunuh monster agresif di sekitar bot secara otomatis.' },
      { key: 'strategy.autoSell', name: 'Auto Sell Items', desc: 'Menjual barang komoditas ke server via /sellgui saat tas penuh.' },
      { key: 'strategy.autoCraft', name: 'Auto Crafting', desc: 'Membuat Crafting Table, Furnace, Chest, dan Tool cadangan secara otomatis.' },
      { key: 'strategy.autoPlace', name: 'Auto Placement', desc: 'Menempatkan Chest, Furnace, dan Crafting Table secara otomatis saat dibutuhkan.' },
      { key: 'strategy.autoSmelt', name: 'Auto Smelting', desc: 'Membakar raw ores (besi, emas, tembaga) menggunakan Furnace terdekat secara otomatis.' },
      { key: 'strategy.farmMode', name: 'Cobble Generator Mode', desc: 'Gunakan mode generator cobblestone/batu biasa (bukan OneBlock).' }
    ];

    features.forEach(f => {
      let val;
      if (f.key === 'strategy.farmMode') {
        val = this.config.strategy.farmMode === 'COBBLE_GEN';
      } else {
        const pathKeys = f.key.split('.');
        // Ensure property defaults to true if undefined to support backward compatibility
        const currentVal = pathKeys.reduce((o, i) => o[i], this.config);
        val = currentVal !== false;
      }
      
      const item = document.createElement('div');
      item.className = 'feature-item';
      item.innerHTML = `
        <div class="feature-info">
          <div class="feature-name">${f.name}</div>
          <div class="feature-desc">${f.desc}</div>
        </div>
        <div class="toggle-wrap">
          <label class="toggle">
            <input type="checkbox" id="feature-${f.key.replace('.', '-')}" ${val ? 'checked' : ''} />
            <span class="toggle-slider"></span>
          </label>
        </div>
      `;
      grid.appendChild(item);
    });
  },

  async saveFeatures() {
    if (!this.config) return;
    
    const toggles = [
      { key: 'authSystem.autoLogin', elemId: 'feature-authSystem-autoLogin' },
      { key: 'subserver.autoJoin', elemId: 'feature-subserver-autoJoin' },
      { key: 'chest.enabled', elemId: 'feature-chest-enabled' },
      { key: 'strategy.randomMiningDelay', elemId: 'feature-strategy-randomMiningDelay' },
      { key: 'strategy.autoBreak', elemId: 'feature-strategy-autoBreak' },
      { key: 'strategy.autoCollect', elemId: 'feature-strategy-autoCollect' },
      { key: 'strategy.autoEat', elemId: 'feature-strategy-autoEat' },
      { key: 'strategy.autoCombat', elemId: 'feature-strategy-autoCombat' },
      { key: 'strategy.autoSell', elemId: 'feature-strategy-autoSell' },
      { key: 'strategy.autoCraft', elemId: 'feature-strategy-autoCraft' },
      { key: 'strategy.autoPlace', elemId: 'feature-strategy-autoPlace' },
      { key: 'strategy.autoSmelt', elemId: 'feature-strategy-autoSmelt' },
      { key: 'strategy.farmMode', elemId: 'feature-strategy-farmMode' }
    ];

    toggles.forEach(t => {
      const isChecked = document.getElementById(t.elemId).checked;
      
      if (t.key === 'strategy.farmMode') {
        this.config.strategy.farmMode = isChecked ? 'COBBLE_GEN' : 'ONEBLOCK';
      } else {
        const pathKeys = t.key.split('.');
        if (pathKeys.length === 2) {
          this.config[pathKeys[0]][pathKeys[1]] = isChecked;
        }
      }
    });

    await this.postConfig();
  },

  async saveAndRestart() {
    await this.saveFeatures();
    await this.restartBot();
  },

  // ─── PRICING ───────────────────────────────────────────────────────────────
  renderPricingTable() {
    const tbody = document.getElementById('pricing-tbody');
    if (!this.config || !this.config.pricing) return;
    tbody.innerHTML = '';

    const filterVal = document.getElementById('pricing-filter-type').value;
    const searchVal = document.getElementById('pricing-search').value.toLowerCase().trim();

    Object.keys(this.config.pricing).forEach(key => {
      const item = this.config.pricing[key];
      
      // Filters
      if (filterVal !== 'ALL' && item.type !== filterVal) return;
      if (searchVal && !key.toLowerCase().includes(searchVal)) return;

      const tr = document.createElement('tr');
      tr.id = `pricing-row-${key}`;
      tr.innerHTML = `
        <td style="font-family: var(--font-mono); font-weight: 600;">${key}</td>
        <td>
          <input type="number" step="0.01" id="price-val-${key}" value="${item.rawSellPrice}" onchange="App.updatePricingKey('${key}')" />
        </td>
        <td>
          <select id="price-type-${key}" onchange="App.updatePricingKey('${key}')">
            <option value="COMMODITY" ${item.type === 'COMMODITY' ? 'selected' : ''}>COMMODITY</option>
            <option value="KEEP" ${item.type === 'KEEP' ? 'selected' : ''}>KEEP</option>
            <option value="RARE" ${item.type === 'RARE' ? 'selected' : ''}>RARE</option>
          </select>
        </td>
        <td>
          <button class="btn-del" onclick="App.deletePricingItem('${key}')" title="Hapus item">🗑</button>
        </td>
      `;
      tbody.appendChild(tr);
    });

    if (tbody.children.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" class="table-loading">Item tidak ditemukan.</td></tr>`;
    }
  },

  filterPricing() {
    this.renderPricingTable();
  },

  updatePricingKey(key) {
    if (!this.config || !this.config.pricing[key]) return;
    const priceVal = parseFloat(document.getElementById(`price-val-${key}`).value) || 0;
    const typeVal = document.getElementById(`price-type-${key}`).value;

    this.config.pricing[key].rawSellPrice = priceVal;
    this.config.pricing[key].type = typeVal;
  },

  deletePricingItem(key) {
    if (confirm(`Apakah Anda yakin ingin menghapus "${key}" dari daftar harga?`)) {
      delete this.config.pricing[key];
      this.renderPricingTable();
    }
  },

  addPricingItem() {
    const key = prompt('Masukkan id block/item minecraft (misal: deepslate_coal_ore):');
    if (!key) return;
    const cleanKey = key.trim().toLowerCase();
    if (this.config.pricing[cleanKey]) {
      this.showToast('Item sudah ada dalam daftar', 'error');
      return;
    }
    
    this.config.pricing[cleanKey] = {
      rawSellPrice: 0.1,
      type: 'COMMODITY'
    };
    this.renderPricingTable();
  },

  async savePricing() {
    await this.postConfig();
  },

  // ─── LOGS STREAMING (SSE) ──────────────────────────────────────────────────
  connectLogSSE() {
    const sse = new EventSource('/api/logs');
    const terminal = document.getElementById('log-terminal');
    const preview = document.getElementById('log-preview');

    sse.onmessage = (event) => {
      const data = JSON.parse(event.data);
      this.appendLogLine(data, terminal, preview);
    };

    sse.onerror = () => {
      sse.close();
      setTimeout(() => this.connectLogSSE(), 3000);
    };
  },

  appendLogLine(entry, terminal, preview) {
    const tsStr = new Date(entry.ts).toLocaleTimeString();
    const line = document.createElement('div');
    line.className = 'log-line';

    // Parse category format e.g. [Miner] Blabla
    const categoryMatch = entry.text.match(/^\[(.*?)\]/);
    const catClass = categoryMatch ? this.getCategoryClass(categoryMatch[1]) : 'log-default';
    
    line.innerHTML = `<span class="log-ts">[${tsStr}]</span><span class="${catClass}">${entry.text}</span>`;
    
    // Terminal appends
    terminal.appendChild(line);

    // Keep terminal size in check
    if (terminal.children.length > 500) terminal.firstChild.remove();
    
    // Preview appends (remove HTML tags for preview)
    const prevLine = document.createElement('div');
    prevLine.innerText = `[${tsStr}] ${entry.text}`;
    preview.appendChild(prevLine);
    if (preview.children.length > 10) preview.firstChild.remove();

    this.filterLogs();
    
    if (this.autoscroll && this.activeSection === 'logs') {
      terminal.scrollTop = terminal.scrollHeight;
    }
    preview.scrollTop = preview.scrollHeight;
  },

  getCategoryClass(cat) {
    const mapping = {
      'Miner': 'log-miner',
      'Inventory': 'log-inv',
      'Combat': 'log-combat',
      'System': 'log-sys',
      'Web': 'log-web',
      'Island': 'log-island',
      'Auto-Smelt': 'log-smelt'
    };
    return mapping[cat] || 'log-default';
  },

  filterLogs() {
    const filterVal = document.getElementById('log-filter').value;
    const lines = document.getElementById('log-terminal').querySelectorAll('.log-line');
    
    lines.forEach(line => {
      if (filterVal === 'ALL') {
        line.classList.remove('hidden');
      } else {
        const text = line.innerText;
        if (text.includes(`[${filterVal}]`)) {
          line.classList.remove('hidden');
        } else {
          line.classList.add('hidden');
        }
      }
    });
  },

  clearLogs() {
    document.getElementById('log-terminal').innerHTML = '';
    this.showToast('Terminal logs dibersihkan', 'info');
  },

  toggleAutoscroll() {
    this.autoscroll = !this.autoscroll;
    const btn = document.getElementById('btn-autoscroll');
    btn.innerText = `⬇ Auto-scroll: ${this.autoscroll ? 'ON' : 'OFF'}`;
  },

  renderInventory() {
    const tbody = document.getElementById('inventory-tbody');
    if (!tbody) return;

    if (!this.botStatus.running || !this.botStatus.inventory || !this.botStatus.inventory.items || this.botStatus.inventory.items.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" class="table-loading">Tas kosong atau bot tidak memegang item.</td></tr>`;
      return;
    }

    tbody.innerHTML = '';
    this.botStatus.inventory.items.forEach(item => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="font-family: var(--font-mono); font-weight: bold; color: var(--accent);">${item.slot}</td>
        <td style="font-weight: 600;">${item.displayName} <span style="font-size: 0.8rem; color: #888; font-family: var(--font-mono);">(${item.name})</span></td>
        <td><span class="badge" style="background: rgba(46, 204, 113, 0.2); color: var(--accent); padding: 2px 8px; border-radius: 4px; font-weight: bold;">${item.count}</span></td>
        <td>
          <button class="btn btn-sm btn-del" onclick="App.dropItem(${item.slot})" style="background: rgba(231, 76, 60, 0.2); color: var(--danger); border: 1px solid rgba(231, 76, 60, 0.4); padding: 4px 8px; font-size: 0.85rem;" title="Buang stack item ini">🗑 Drop Stack</button>
        </td>
      `;
      tbody.appendChild(tr);
    });
  },

  renderOfflineInventory() {
    const tbody = document.getElementById('inventory-tbody');
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="4" class="table-loading">Bot sedang offline.</td></tr>`;
    }
  },

  async refreshInventory() {
    this.showToast('Menyegarkan inventori...', 'info');
    try {
      const res = await fetch('/api/status');
      const data = await res.json();
      this.botStatus = data;
      this.renderStatus();
    } catch (e) {
      this.showToast('Gagal menyegarkan status inventori', 'error');
    }
  },

  async dropItem(slot) {
    if (!confirm(`Apakah Anda yakin ingin membuang item pada slot ${slot}?`)) return;
    this.showToast(`Membuang item di slot ${slot}...`, 'info');
    try {
      const res = await fetch('/api/inventory/drop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slot })
      });
      const data = await res.json();
      if (data.ok) {
        this.showToast(`Berhasil membuang item slot ${slot}`, 'success');
        this.refreshInventory();
      } else {
        this.showToast(`Gagal membuang item: ${data.error}`, 'error');
      }
    } catch (e) {
      this.showToast('Koneksi server gagal', 'error');
    }
  },

  async sendChat() {
    const input = document.getElementById('chat-input');
    const msg = input.value.trim();
    if (!msg) return;

    this.showToast(`Mengirim pesan...`, 'info');
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: msg })
      });
      const data = await res.json();
      if (data.ok) {
        this.showToast('Pesan berhasil terkirim!', 'success');
        input.value = '';
      } else {
        this.showToast(`Gagal mengirim: ${data.error}`, 'error');
      }
    } catch (e) {
      this.showToast('Koneksi server gagal', 'error');
    }
  },

  async warpToIsland() {
    this.showToast('Mengirim perintah teleport /is...', 'info');
    try {
      const res = await fetch('/api/action/warp', {
        method: 'POST'
      });
      const data = await res.json();
      if (data.ok) {
        this.showToast('Teleportasi dipicu!', 'success');
      } else {
        this.showToast(`Gagal teleport: ${data.error}`, 'error');
      }
    } catch (e) {
      this.showToast('Koneksi server gagal', 'error');
    }
  }
};

window.addEventListener('DOMContentLoaded', () => App.init());
