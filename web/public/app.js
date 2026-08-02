/**
 * SPA Frontend Script for MC Bot Dashboard
 * Modified to support Multi-Bot operations and Proxy Configuration.
 */

const App = {
  activeSection: 'overview',
  config: null,
  botStatus: { running: false, phase: 'offline' },
  botsStatus: [],
  selectedBotUsername: null,
  autoscroll: true,
  logFilter: 'ALL',
  chartInstance: null,
  chartHistories: {},

  init() {
    this.setupNavigation();
    this.setupMobileMenu();
    this.loadConfig();
    this.initChart();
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
      bots: 'Kelola MCMiner (Multi-Miner)',
      features: 'Fitur MCMiner',
      inventory: 'Isi Tas (Inventory)',
      config: 'Konfigurasi MCMiner',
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
    if (!this.selectedBotUsername) return this.showToast('Pilih MCMiner terlebih dahulu', 'error');
    await this.controlBotAction(this.selectedBotUsername, 'start');
  },

  async stopBot() {
    if (!this.selectedBotUsername) return this.showToast('Pilih MCMiner terlebih dahulu', 'error');
    await this.controlBotAction(this.selectedBotUsername, 'stop');
  },

  async restartBot() {
    if (!this.selectedBotUsername) return this.showToast('Pilih MCMiner terlebih dahulu', 'error');
    await this.controlBotAction(this.selectedBotUsername, 'restart');
  },

  async controlBotAction(username, action) {
    this.updateLastAction(`${action.toUpperCase()} MCMiner ${username}...`);
    const btn = document.getElementById(`btn-${action}`);
    if (btn) {
      btn.classList.add('btn-loading');
      btn.disabled = true;
    }
    try {
      const res = await fetch(`/api/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username })
      });
      const data = await res.json();
      if (data.ok) {
        this.showToast(`MCMiner ${username} berhasil di-${action}`, 'success');
      } else {
        this.showToast(`Gagal ${action} MCMiner: ${data.error}`, 'error');
      }
    } catch (e) {
      this.showToast('Koneksi backend error', 'error');
    } finally {
      if (btn) {
        btn.classList.remove('btn-loading');
        btn.disabled = false;
      }
    }
  },

  updateLastAction(text) {
    document.getElementById('last-action').innerText = `[Aksi] ${text} (${new Date().toLocaleTimeString()})`;
  },

  async toggleFloorPlacer(checked) {
    if (!this.selectedBotUsername) return this.showToast('Pilih MCMiner terlebih dahulu', 'error');
    const endpoint = checked ? '/api/floor/start' : '/api/floor/stop';
    this.updateLastAction(`${checked ? 'START' : 'STOP'} floor placer for MCMiner ${this.selectedBotUsername}...`);
    const toggle = document.getElementById('floor-placer-toggle');
    if (toggle) toggle.disabled = true;
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: this.selectedBotUsername })
      });
      const data = await res.json();
      if (data.ok) {
        this.showToast(`Floor placer ${checked ? 'diaktifkan' : 'dinonaktifkan'}`, 'success');
      } else {
        this.showToast(`Gagal merubah status floor placer: ${data.error}`, 'error');
        document.getElementById('floor-placer-toggle').checked = !checked;
      }
    } catch (e) {
      this.showToast('Koneksi backend error', 'error');
      document.getElementById('floor-placer-toggle').checked = !checked;
    } finally {
      if (toggle) toggle.disabled = false;
    }
  },

  toggleCustomBoundsFields(checked) {
    const row = document.getElementById('floor-bounds-row');
    if (row) {
      row.style.display = checked ? 'flex' : 'none';
    }
  },

  async saveFloorSettings() {
    if (!this.selectedBotUsername) return this.showToast('Pilih MCMiner terlebih dahulu', 'error');
    const radius = parseInt(document.getElementById('floor-radius').value, 10);
    const yLevel = parseInt(document.getElementById('floor-yLevel').value, 10);
    const cx = parseInt(document.getElementById('floor-chest-x').value, 10);
    const cy = parseInt(document.getElementById('floor-chest-y').value, 10);
    const cz = parseInt(document.getElementById('floor-chest-z').value, 10);

    const useCustomBounds = document.getElementById('floor-custom-bounds-toggle').checked;
    const minX = parseInt(document.getElementById('floor-min-x').value, 10);
    const maxX = parseInt(document.getElementById('floor-max-x').value, 10);
    const minZ = parseInt(document.getElementById('floor-min-z').value, 10);
    const maxZ = parseInt(document.getElementById('floor-max-z').value, 10);

    if (isNaN(radius) || isNaN(yLevel) || isNaN(cx) || isNaN(cy) || isNaN(cz)) {
      return this.showToast('Mohon masukkan angka koordinat & radius dengan benar', 'error');
    }

    if (useCustomBounds && (isNaN(minX) || isNaN(maxX) || isNaN(minZ) || isNaN(maxZ))) {
      return this.showToast('Mohon masukkan angka koordinat batas kustom dengan benar', 'error');
    }

    const settings = {
      radius,
      yLevel,
      chest: { x: cx, y: cy, z: cz },
      useCustomBounds,
      bounds: { minX, maxX, minZ, maxZ }
    };

    // Save to configuration object in memory
    if (this.config) {
      const botList = this.config.bots || [];
      const botIdx = botList.findIndex(b => b.username === this.selectedBotUsername);
      const targetObj = (botIdx !== -1) ? this.config.bots[botIdx] : this.config;
      
      if (!targetObj.floorPlacer) targetObj.floorPlacer = {};
      targetObj.floorPlacer.radius = radius;
      targetObj.floorPlacer.yLevel = yLevel;
      targetObj.floorPlacer.chest = { x: cx, y: cy, z: cz };
      targetObj.floorPlacer.useCustomBounds = useCustomBounds;
      targetObj.floorPlacer.bounds = { minX, maxX, minZ, maxZ };
    }

    try {
      // 1. Post permanent config to disk
      await this.postConfig();

      // 2. Configure active bot instance in-memory instantly
      const res = await fetch('/api/floor/configure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: this.selectedBotUsername, settings })
      });
      const data = await res.json();
      if (data.ok) {
        this.showToast('Pengaturan floor placer berhasil disimpan', 'success');
      } else {
        this.showToast(`Gagal menyinkronkan pengaturan ke MCMiner aktif: ${data.error}`, 'error');
      }
    } catch (e) {
      this.showToast('Koneksi backend error', 'error');
    }
  },

  // ─── POLLING & LIVE STATUS ─────────────────────────────────────────────────
  startStatusPolling() {
    const poll = async () => {
      try {
        const res = await fetch('/api/status');
        const data = await res.json();
        
        this.botsStatus = data.bots || [];

        // Self-Healing: If server container restarts and wipes bots config, re-upload config from browser memory safely
        if (this.config && this.config.bots && this.config.bots.length > 0) {
          const enabledBots = this.config.bots.filter(b => b.enabled !== false);
          const serverUsernames = this.botsStatus.map(b => b.username);
          const missingFromServer = enabledBots.some(b => !serverUsernames.includes(b.username));
          
          if (missingFromServer) {
            console.log('[Self-Healing] Server lost custom bots configuration. Merging and restoring from memory...');
            fetch('/api/config')
              .then(r => r.json())
              .then(async (serverCfg) => {
                if (serverCfg) {
                  serverCfg.bots = serverCfg.bots || [];
                  const sUsernames = serverCfg.bots.map(b => b.username);
                  const missing = this.config.bots.filter(b => !sUsernames.includes(b.username));
                  if (missing.length > 0) {
                    serverCfg.bots = [...serverCfg.bots, ...missing];
                    this.config = serverCfg;
                    await this.postConfig();
                  }
                }
              })
              .catch(err => console.error('[Self-Healing Error] Sync failed:', err));
          }
        }

        this.updateBotSelector();
        this.renderBotsList();

        // Rekam riwayat chart untuk semua bot yang sedang berjalan
        this.botsStatus.forEach(bot => {
          if (bot.running) {
            this.addChartHistoryPoint(bot);
          }
        });

        // Default selected bot to first available if not set
        if (!this.selectedBotUsername && this.botsStatus.length > 0) {
          this.selectBot(this.botsStatus[0].username);
        }

        const activeBotStatus = this.botsStatus.find(b => b.username === this.selectedBotUsername);
        if (activeBotStatus) {
          this.botStatus = activeBotStatus;
          this.renderStatus();
          this.updateChart();
        } else {
          this.botStatus = { running: false, phase: 'offline' };
          this.renderOfflineStatus();
        }
        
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

  updateBotSelector() {
    const select = document.getElementById('active-bot-select');
    if (!select) return;
    const currentVal = select.value || this.selectedBotUsername;

    const usernames = [];
    if (this.config && this.config.server && this.config.server.username) {
      usernames.push(this.config.server.username);
    }
    
    if (this.config && this.config.bots) {
      this.config.bots.forEach(b => {
        if (!usernames.includes(b.username)) usernames.push(b.username);
      });
    }
    
    this.botsStatus.forEach(b => {
      if (!usernames.includes(b.username)) usernames.push(b.username);
    });

    select.innerHTML = usernames.map(u => `<option value="${u}">${u}</option>`).join('');
    if (usernames.includes(currentVal)) {
      select.value = currentVal;
    } else if (usernames.length > 0) {
      select.value = usernames[0];
      this.selectedBotUsername = usernames[0];
    }
  },

  selectBot(username) {
    this.selectedBotUsername = username;
    const activeBotStatus = this.botsStatus.find(b => b.username === username);
    if (activeBotStatus) {
      this.botStatus = activeBotStatus;
      this.renderStatus();
      this.updateChart();
    } else {
      this.botStatus = { running: false, phase: 'offline' };
      this.renderOfflineStatus();
    }
    
    const preview = document.getElementById('log-preview');
    if (preview) {
      preview.innerHTML = '';
    }

    this.renderInventory();
    this.filterLogs();
    this.renderFeaturesGrid();
    this.loadFloorSettingsIntoForm();
    this.renderConfigForm();
  },

  loadFloorSettingsIntoForm() {
    if (!this.config) return;
    const botList = this.config.bots || [];
    const botIdx = botList.findIndex(b => b.username === this.selectedBotUsername);
    const targetObj = (botIdx !== -1) ? this.config.bots[botIdx] : this.config;
    
    const fp = targetObj.floorPlacer || {};
    
    const rInput = document.getElementById('floor-radius');
    const yInput = document.getElementById('floor-yLevel');
    const cxInput = document.getElementById('floor-chest-x');
    const cyInput = document.getElementById('floor-chest-y');
    const czInput = document.getElementById('floor-chest-z');
    
    const boundsToggle = document.getElementById('floor-custom-bounds-toggle');
    const minXInput = document.getElementById('floor-min-x');
    const maxXInput = document.getElementById('floor-max-x');
    const minZInput = document.getElementById('floor-min-z');
    const maxZInput = document.getElementById('floor-max-z');

    if (rInput) rInput.value = fp.radius !== undefined ? fp.radius : 5;
    if (yInput) yInput.value = fp.yLevel !== undefined ? fp.yLevel : 98;
    
    const chest = fp.chest || targetObj.chest || {};
    if (cxInput) cxInput.value = chest.x !== undefined ? chest.x : '';
    if (cyInput) cyInput.value = chest.y !== undefined ? chest.y : '';
    if (czInput) czInput.value = chest.z !== undefined ? chest.z : '';
    
    const useCustomBounds = !!fp.useCustomBounds;
    if (boundsToggle) {
      boundsToggle.checked = useCustomBounds;
      this.toggleCustomBoundsFields(useCustomBounds);
    }
    
    const bounds = fp.bounds || {};
    if (minXInput) minXInput.value = bounds.minX !== undefined ? bounds.minX : '';
    if (maxXInput) maxXInput.value = bounds.maxX !== undefined ? bounds.maxX : '';
    if (minZInput) minZInput.value = bounds.minZ !== undefined ? bounds.minZ : '';
    if (maxZInput) maxZInput.value = bounds.maxZ !== undefined ? bounds.maxZ : '';
  },

  // ─── CHARTS & GRAPHS ───────────────────────────────────────────────────────
  initChart() {
    const canvas = document.getElementById('metrics-chart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    
    // Custom styling inside Chart.js to match the glassmorphic dark theme
    this.chartInstance = new Chart(ctx, {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          {
            label: 'Blok Ditambang (Mined)',
            data: [],
            borderColor: '#00dc82', // var(--accent)
            backgroundColor: 'rgba(0, 220, 130, 0.05)',
            borderWidth: 2,
            pointRadius: 2,
            pointHoverRadius: 5,
            yAxisID: 'y1',
            tension: 0.35
          },
          {
            label: 'Kapasitas Tas (Inventory %)',
            data: [],
            borderColor: '#ffb347', // var(--warn)
            backgroundColor: 'rgba(255, 179, 71, 0.05)',
            borderWidth: 2,
            pointRadius: 2,
            pointHoverRadius: 5,
            yAxisID: 'y',
            tension: 0.35
          },
          {
            label: 'Daya Tahan Alat (Tool %)',
            data: [],
            borderColor: '#00b4ff', // var(--accent-2)
            backgroundColor: 'rgba(0, 180, 255, 0.05)',
            borderWidth: 2,
            pointRadius: 2,
            pointHoverRadius: 5,
            yAxisID: 'y',
            tension: 0.35
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false
        },
        scales: {
          y: {
            type: 'linear',
            display: true,
            position: 'left',
            min: 0,
            max: 100,
            grid: {
              color: 'rgba(255, 255, 255, 0.04)'
            },
            ticks: {
              color: '#7a9e90', // var(--text-secondary)
              font: { family: 'Inter' },
              callback: function(value) {
                return value + '%';
              }
            },
            title: {
              display: true,
              text: 'Persentase (%)',
              color: '#7a9e90',
              font: { family: 'Inter', weight: 600 }
            }
          },
          y1: {
            type: 'linear',
            display: true,
            position: 'right',
            grid: {
              drawOnChartArea: false
            },
            ticks: {
              color: '#7a9e90',
              font: { family: 'Inter' }
            },
            title: {
              display: true,
              text: 'Total Blok',
              color: '#7a9e90',
              font: { family: 'Inter', weight: 600 }
            }
          },
          x: {
            grid: {
              color: 'rgba(255, 255, 255, 0.04)'
            },
            ticks: {
              color: '#7a9e90',
              font: { family: 'Inter' },
              maxRotation: 0,
              autoSkip: true,
              maxTicksLimit: 8
            }
          }
        },
        plugins: {
          legend: {
            position: 'top',
            labels: {
              color: '#e8f4f0', // var(--text-primary)
              font: { family: 'Inter', size: 12, weight: 500 },
              boxWidth: 12,
              usePointStyle: true,
              pointStyle: 'circle'
            }
          },
          tooltip: {
            backgroundColor: 'rgba(13, 17, 23, 0.95)',
            titleColor: '#e8f4f0',
            bodyColor: '#e8f4f0',
            borderColor: 'rgba(0, 220, 130, 0.2)',
            borderWidth: 1,
            titleFont: { family: 'Inter', weight: 600 },
            bodyFont: { family: 'Inter' },
            padding: 10,
            displayColors: true,
            boxWidth: 8,
            boxPadding: 4
          }
        }
      }
    });
  },

  addChartHistoryPoint(bot) {
    if (!this.chartHistories) this.chartHistories = {};
    if (!this.chartHistories[bot.username]) {
      this.chartHistories[bot.username] = [];
    }
    const history = this.chartHistories[bot.username];
    const nowStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    
    const broken = bot.progress ? (bot.progress.broken || 0) : 0;
    const invPercent = bot.inventory ? (bot.inventory.percent || 0) : 0;
    const toolPercent = (bot.tool && bot.tool.totalMaxDurability) ? ((bot.tool.totalDurability / bot.tool.totalMaxDurability) * 100) : 100;
    
    // Hindari duplikasi timestamp
    if (history.length > 0 && history[history.length - 1].time === nowStr) {
      return;
    }
    
    history.push({
      time: nowStr,
      broken: broken,
      inventory: invPercent,
      tool: toolPercent
    });
    
    // Batasi riwayat ke 40 titik data saja agar visualisasi rapi dan tidak lag
    if (history.length > 40) {
      history.shift();
    }
  },

  updateChart() {
    if (!this.selectedBotUsername) return;
    const history = (this.chartHistories && this.chartHistories[this.selectedBotUsername]) || [];
    
    if (!this.chartInstance) {
      this.initChart();
    }
    
    if (!this.chartInstance) return;

    const labels = history.map(h => h.time);
    const brokenData = history.map(h => h.broken);
    const invData = history.map(h => h.inventory);
    const toolData = history.map(h => h.tool);
    
    this.chartInstance.data.labels = labels;
    this.chartInstance.data.datasets[0].data = brokenData;
    this.chartInstance.data.datasets[1].data = invData;
    this.chartInstance.data.datasets[2].data = toolData;
    this.chartInstance.update('none'); // Update tanpa animasi agar performa optimal saat polling cepat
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
      userVal.innerText = 'MCMiner is stopped';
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

    // Tool Durability UI
    const toolLabel = document.getElementById('bot-tool-label');
    const toolDurVal = document.getElementById('bot-tool-dur');
    const toolDurBar = document.getElementById('tool-dur-bar');
    const toolEstVal = document.getElementById('bot-tool-est');

    if (this.botStatus.running && this.botStatus.tool) {
      const tool = this.botStatus.tool;
      const toolName = tool.name.replace(/_/g, ' ');
      toolLabel.innerText = 'Durability ' + toolName.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

      if (tool.totalDurability !== null && tool.totalMaxDurability) {
        const pct = (tool.totalDurability / tool.totalMaxDurability) * 100;
        toolDurVal.innerText = `${tool.totalDurability}/${tool.totalMaxDurability} (${tool.toolCount} buah)`;
        toolDurBar.style.width = `${pct}%`;
        
        if (pct > 50) {
          toolDurBar.style.background = 'linear-gradient(90deg, var(--accent), var(--accent))';
        } else if (pct > 20) {
          toolDurBar.style.background = 'linear-gradient(90deg, var(--warn), var(--warn))';
        } else {
          toolDurBar.style.background = 'linear-gradient(90deg, var(--danger), var(--danger))';
        }
        
        toolEstVal.innerText = `Estimasi: ${tool.timeRemaining}`;
      } else {
        toolDurVal.innerText = '--';
        toolDurBar.style.width = '0%';
        toolEstVal.innerText = 'Bukan Alat Standard';
      }
    } else {
      toolLabel.innerText = 'Durability Pickaxe';
      toolDurVal.innerText = '--';
      toolDurBar.style.width = '0%';
      toolEstVal.innerText = 'MCMiner tidak memegang alat';
    }

    // Floor Placer UI
    if (this.botStatus.running && this.botStatus.floorPlacer) {
      const fp = this.botStatus.floorPlacer;
      const toggle = document.getElementById('floor-placer-toggle');
      if (document.activeElement !== toggle) {
        toggle.checked = fp.active;
      }
      document.getElementById('floor-status-text').innerText = fp.active ? 'Aktif' : 'Nonaktif';
      
      const rInput = document.getElementById('floor-radius');
      const yInput = document.getElementById('floor-yLevel');
      const cxInput = document.getElementById('floor-chest-x');
      const cyInput = document.getElementById('floor-chest-y');
      const czInput = document.getElementById('floor-chest-z');
      
      const boundsToggle = document.getElementById('floor-custom-bounds-toggle');
      const minXInput = document.getElementById('floor-min-x');
      const maxXInput = document.getElementById('floor-max-x');
      const minZInput = document.getElementById('floor-min-z');
      const maxZInput = document.getElementById('floor-max-z');

      if (document.activeElement !== boundsToggle) {
        boundsToggle.checked = !!fp.useCustomBounds;
        this.toggleCustomBoundsFields(!!fp.useCustomBounds);
      }
      // Inputs value overrides removed from status polling to prevent race reset bug.

      const placed = fp.placed || 0;
      const total = fp.total || 0;
      const pct = total > 0 ? ((placed / total) * 100).toFixed(1) : 0;
      document.getElementById('floor-placer-progress-text').innerText = `Progres: ${placed}/${total} blok (${pct}%)`;
      document.getElementById('floor-progress-bar').style.width = `${pct}%`;
    } else {
      document.getElementById('floor-placer-toggle').checked = false;
      document.getElementById('floor-status-text').innerText = 'Nonaktif';
      document.getElementById('floor-custom-bounds-toggle').checked = false;
      this.toggleCustomBoundsFields(false);
      document.getElementById('floor-placer-progress-text').innerText = 'Progres: --';
      document.getElementById('floor-progress-bar').style.width = '0%';
    }
    this.drawRadar();
  },

  renderOfflineStatus() {
    document.getElementById('floor-placer-toggle').checked = false;
    document.getElementById('floor-status-text').innerText = 'Nonaktif';
    document.getElementById('floor-custom-bounds-toggle').checked = false;
    this.toggleCustomBoundsFields(false);
    document.getElementById('floor-placer-progress-text').innerText = 'Progres: --';
    document.getElementById('floor-progress-bar').style.width = '0%';

    document.getElementById('sidebar-status-text').innerText = 'Offline';
    document.getElementById('sidebar-dot').className = 'badge-dot danger';
    document.getElementById('bot-phase').innerText = 'STOPPED';
    document.getElementById('bot-phase').style.color = 'var(--danger)';
    document.getElementById('bot-username').innerText = this.selectedBotUsername ? `${this.selectedBotUsername} (Offline)` : 'Server disconnected';
    document.getElementById('bot-health').innerText = '--';
    document.getElementById('health-bar').style.width = '0%';
    document.getElementById('bot-progress').innerText = '--';
    document.getElementById('progress-bar').style.width = '0%';
    document.getElementById('bot-inv').innerText = '--';
    document.getElementById('inv-bar').style.width = '0%';
    this.renderOfflineInventory();

    document.getElementById('bot-tool-label').innerText = 'Durability Pickaxe';
    document.getElementById('bot-tool-dur').innerText = '--';
    document.getElementById('tool-dur-bar').style.width = '0%';
    document.getElementById('bot-tool-est').innerText = 'MCMiner sedang offline';
    this.drawRadar();
  },

  drawRadar() {
    const canvas = document.getElementById('radar-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;

    // Clear canvas
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    // Draw grid lines
    ctx.strokeStyle = '#1f1f23';
    ctx.lineWidth = 1;
    const gridSize = 20;
    for (let x = 0; x < w; x += gridSize) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += gridSize) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    if (!this.botStatus || !this.botStatus.running) {
      ctx.fillStyle = '#52525b';
      ctx.font = '12px var(--font-mono)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('MCMiner Offline', w / 2, h / 2);
      return;
    }

    const ob = this.botStatus.oneblock || { x: 0, y: 60, z: 0 };
    const botPos = this.botStatus.position || { x: 0, y: 60, z: 0 };
    const chest = this.botStatus.chest || { x: 0, y: 0, z: 0 };
    const stand = this.botStatus.standCoords || { x: 0, y: 0, z: 0 };

    const scale = 14;
    const cx = w / 2;
    const cy = h / 2;

    const toCanvasCoords = (x, z) => {
      const rx = x - ob.x;
      const rz = z - ob.z;
      return {
        x: cx + rx * scale,
        y: cy + rz * scale
      };
    };

    // Draw floor placer bounds if active
    if (this.botStatus.floorPlacer) {
      const fp = this.botStatus.floorPlacer;
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.4)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      
      if (fp.useCustomBounds && fp.bounds) {
        const min = toCanvasCoords(fp.bounds.minX, fp.bounds.minZ);
        const max = toCanvasCoords(fp.bounds.maxX, fp.bounds.maxZ);
        ctx.strokeRect(min.x, min.y, max.x - min.x, max.y - min.y);
      } else if (fp.radius) {
        const radius = fp.radius;
        const min = toCanvasCoords(ob.x - radius, ob.z - radius);
        const max = toCanvasCoords(ob.x + radius, ob.z + radius);
        ctx.strokeRect(min.x, min.y, max.x - min.x, max.y - min.y);
      }
      ctx.setLineDash([]);
    }

    // 0. Draw Nearby Blocks (Cobble, Water, Lava, Ores, etc.)
    if (this.botStatus.nearbyBlocks && Array.isArray(this.botStatus.nearbyBlocks)) {
      this.botStatus.nearbyBlocks.forEach(block => {
        const coords = toCanvasCoords(block.x, block.z);
        if (block.x === ob.x && block.z === ob.z) return;
        if (chest && block.x === chest.x && block.z === chest.z) return;

        let color = '#3f3f46';
        if (block.name.includes('water')) {
          color = '#1d4ed8';
        } else if (block.name.includes('lava')) {
          color = '#ea580c';
        } else if (block.name.includes('cobblestone') || block.name === 'stone') {
          color = '#52525b';
        } else if (block.name.includes('diamond_ore')) {
          color = '#0ea5e9';
        } else if (block.name.includes('emerald_ore')) {
          color = '#10b981';
        } else if (block.name.includes('gold_ore')) {
          color = '#eab308';
        } else if (block.name.includes('iron_ore')) {
          color = '#d4d4d8';
        } else if (block.name.includes('coal_ore')) {
          color = '#18181b';
        } else if (block.name.includes('chest') || block.name.includes('barrel')) {
          color = '#7c2d12';
        } else if (block.name.includes('grass') || block.name.includes('dirt')) {
          color = '#065f46';
        }

        ctx.fillStyle = color;
        ctx.fillRect(coords.x - 6, coords.y - 6, 12, 12);
        ctx.strokeStyle = 'rgba(0,0,0,0.15)';
        ctx.lineWidth = 0.5;
        ctx.strokeRect(coords.x - 6, coords.y - 6, 12, 12);
      });
    }

    // 1. Draw OneBlock (Green square)
    const obCoords = toCanvasCoords(ob.x, ob.z);
    ctx.fillStyle = '#10b981';
    ctx.fillRect(obCoords.x - 6, obCoords.y - 6, 12, 12);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.strokeRect(obCoords.x - 6, obCoords.y - 6, 12, 12);

    // 2. Draw Standing position (Blue square)
    if (stand && stand.x !== undefined && stand.x !== 0) {
      const stCoords = toCanvasCoords(stand.x, stand.z);
      ctx.fillStyle = '#0ea5e9';
      ctx.fillRect(stCoords.x - 5, stCoords.y - 5, 10, 10);
      ctx.fillStyle = '#ffffff';
      ctx.font = '8px var(--font-mono)';
      ctx.textAlign = 'center';
      ctx.fillText('S', stCoords.x, stCoords.y - 8);
    }

    // 2.5 Draw Cobble Generator Coords (Gray squares)
    const drawCobbleGen = (c) => {
      if (c && c.x !== undefined && c.x !== 0) {
        const cCoords = toCanvasCoords(c.x, c.z);
        ctx.fillStyle = '#71717a'; // gray
        ctx.fillRect(cCoords.x - 5, cCoords.y - 5, 10, 10);
        ctx.strokeStyle = '#a1a1aa';
        ctx.lineWidth = 1;
        ctx.strokeRect(cCoords.x - 5, cCoords.y - 5, 10, 10);
        ctx.fillStyle = '#ffffff';
        ctx.font = '8px var(--font-mono)';
        ctx.textAlign = 'center';
        ctx.fillText('G', cCoords.x, cCoords.y - 8);
      }
    };

    const cobgen = this.botStatus.cobbleGenCoords;
    if (cobgen) {
      if (Array.isArray(cobgen)) {
        cobgen.forEach(c => drawCobbleGen(c));
      } else {
        drawCobbleGen(cobgen);
      }
    }

    // 3. Draw Chest (Brown square)
    if (chest && chest.x !== undefined && chest.x !== 0) {
      const chCoords = toCanvasCoords(chest.x, chest.z);
      ctx.fillStyle = '#b45309';
      ctx.fillRect(chCoords.x - 6, chCoords.y - 6, 12, 12);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1;
      ctx.strokeRect(chCoords.x - 6, chCoords.y - 6, 12, 12);
      ctx.fillStyle = '#ffffff';
      ctx.font = '8px var(--font-mono)';
      ctx.textAlign = 'center';
      ctx.fillText('C', chCoords.x, chCoords.y - 8);
    }

    // 4. Draw Bot Position (Red Circle + label)
    if (this.botStatus.position) {
      const botCoords = toCanvasCoords(botPos.x, botPos.z);
      ctx.beginPath();
      ctx.arc(botCoords.x, botCoords.y, 6, 0, 2 * Math.PI);
      ctx.fillStyle = '#ef4444';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#fafafa';
      ctx.font = '10px var(--font-mono)';
      ctx.textAlign = 'left';
      ctx.fillText(`Bot: ${botPos.x}, ${botPos.z}`, 10, h - 12);
    }

    // Legend
    ctx.fillStyle = '#fafafa';
    ctx.font = '9px var(--font-mono)';
    ctx.textAlign = 'left';
    ctx.fillText('■ OneBlock', 10, 15);
    ctx.fillStyle = '#0ea5e9';
    ctx.fillText('■ Stand Spot', 10, 27);
    ctx.fillStyle = '#b45309';
    ctx.fillText('■ Chest', 10, 39);
    ctx.fillStyle = '#ef4444';
    ctx.fillText('● Player', 10, 51);
    ctx.fillStyle = '#71717a';
    ctx.fillText('■ Cobble Gen', 10, 63);
  },

  renderBotsList() {
    const tbody = document.getElementById('bots-tbody');
    if (!tbody) return;

    const botConfigs = [];
    if (this.config) {
      const hasCustomBots = this.config.bots && Array.isArray(this.config.bots) && this.config.bots.length > 0;
      
      if (!hasCustomBots) {
        // Main fallback bot
        botConfigs.push({
          username: this.config.server.username,
          proxy: this.config.proxy,
          enabled: true,
          isFallback: true
        });
      } else {
        // Additional custom bots
        this.config.bots.forEach((b, idx) => {
          botConfigs.push(Object.assign({}, b, { origIndex: idx }));
        });
      }
    }

    if (botConfigs.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-secondary);">Tidak ada MCMiner yang dikonfigurasi.</td></tr>`;
      return;
    }

    tbody.innerHTML = '';
    botConfigs.forEach((botCfg) => {
      const status = this.botsStatus.find(b => b.username === botCfg.username);
      const isOnline = status ? status.running : false;
      const phase = status ? status.phase.toUpperCase() : 'OFFLINE';
      
      const proxyText = (botCfg.proxy && botCfg.proxy.enabled) 
        ? `<span style="color: var(--accent); font-size: 0.85rem;">Aktif (${botCfg.proxy.url.replace(/:[^:]*@/, ':***@')})</span>` 
        : `<span style="color: var(--text-secondary); font-size: 0.85rem;">Nonaktif</span>`;
         
      const statusBadge = isOnline
        ? `<span class="bot-badge" style="background: rgba(0, 220, 130, 0.1); color: var(--accent); padding: 4px 8px; border-radius: 4px; font-size: 0.85rem;"><span class="badge-dot online"></span> ${phase}</span>`
        : `<span class="bot-badge" style="background: rgba(255, 77, 109, 0.1); color: var(--danger); padding: 4px 8px; border-radius: 4px; font-size: 0.85rem;"><span class="badge-dot danger"></span> OFFLINE</span>`;

      const toggleBtn = isOnline
        ? `<button class="btn btn-ghost btn-sm" onclick="App.controlBotAction('${botCfg.username}', 'stop')" style="padding: 2px 6px; font-size: 0.75rem; border-color: var(--danger); color: var(--danger);">Stop</button>`
        : `<button class="btn btn-ghost btn-sm" onclick="App.controlBotAction('${botCfg.username}', 'start')" style="padding: 2px 6px; font-size: 0.75rem; border-color: var(--accent); color: var(--accent);">Start</button>`;

      const editAction = botCfg.isFallback 
        ? `<span style="color: var(--text-secondary); font-size: 0.8rem;">MCMiner Global</span>`
        : `<button class="btn btn-ghost btn-sm" onclick="App.editBotForm(${botCfg.origIndex})" style="padding: 2px 6px; font-size: 0.75rem;">Edit</button>
           <button class="btn btn-ghost btn-sm" onclick="App.deleteBot(${botCfg.origIndex})" style="padding: 2px 6px; font-size: 0.75rem; border-color: var(--danger); color: var(--danger);">Hapus</button>`;

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="font-weight: 600; color: var(--text-primary);">${botCfg.username}</td>
        <td>${proxyText}</td>
        <td>${statusBadge}</td>
        <td>
          <div style="display: flex; gap: 6px; align-items: center;">
            ${toggleBtn}
            <button class="btn btn-ghost btn-sm" onclick="App.controlBotAction('${botCfg.username}', 'restart')" style="padding: 2px 6px; font-size: 0.75rem;">Restart</button>
            ${editAction}
          </div>
        </td>
      `;
      tbody.appendChild(tr);
    });
  },

  showAddBotForm() {
    document.getElementById('bot-form-index').value = '-1';
    document.getElementById('bot-form-username').value = '';
    document.getElementById('bot-form-password').value = '';
    document.getElementById('bot-form-proxy-enabled').value = 'false';
    document.getElementById('bot-form-proxy-url').value = '';
    
    // Clear custom coordinates & subserver inputs
    document.getElementById('bot-form-join-cmd').value = '';
    document.getElementById('bot-form-island-cmd').value = '';
    document.getElementById('bot-form-ob-x').value = '';
    document.getElementById('bot-form-ob-y').value = '';
    document.getElementById('bot-form-ob-z').value = '';
    document.getElementById('bot-form-chest-x').value = '';
    document.getElementById('bot-form-chest-y').value = '';
    document.getElementById('bot-form-chest-z').value = '';
    document.getElementById('bot-form-stand-x').value = '';
    document.getElementById('bot-form-stand-y').value = '';
    document.getElementById('bot-form-stand-z').value = '';
    document.getElementById('bot-form-cobgen-list').value = '';

    document.getElementById('bot-form-title').innerText = '👤 Tambah MCMiner Baru';
    document.getElementById('bot-form-card').style.display = 'block';
  },

  hideBotForm() {
    document.getElementById('bot-form-card').style.display = 'none';
  },

  editBotForm(index) {
    if (!this.config || !this.config.bots || !this.config.bots[index]) return;
    const botCfg = this.config.bots[index];
    document.getElementById('bot-form-index').value = String(index);
    document.getElementById('bot-form-username').value = botCfg.username;
    document.getElementById('bot-form-password').value = botCfg.password || '';
    document.getElementById('bot-form-proxy-enabled').value = botCfg.proxy ? String(botCfg.proxy.enabled) : 'false';
    document.getElementById('bot-form-proxy-url').value = botCfg.proxy ? (botCfg.proxy.url || '') : '';
    
    // Populate custom coordinates & subserver inputs
    document.getElementById('bot-form-join-cmd').value = botCfg.subserver ? (botCfg.subserver.joinCommand || '') : '';
    document.getElementById('bot-form-island-cmd').value = botCfg.island ? (botCfg.island.createCommand || '') : '';
    
    document.getElementById('bot-form-ob-x').value = botCfg.oneblock ? (botCfg.oneblock.x !== undefined ? botCfg.oneblock.x : '') : '';
    document.getElementById('bot-form-ob-y').value = botCfg.oneblock ? (botCfg.oneblock.y !== undefined ? botCfg.oneblock.y : '') : '';
    document.getElementById('bot-form-ob-z').value = botCfg.oneblock ? (botCfg.oneblock.z !== undefined ? botCfg.oneblock.z : '') : '';
    
    document.getElementById('bot-form-chest-x').value = botCfg.chest ? (botCfg.chest.x !== undefined ? botCfg.chest.x : '') : '';
    document.getElementById('bot-form-chest-y').value = botCfg.chest ? (botCfg.chest.y !== undefined ? botCfg.chest.y : '') : '';
    document.getElementById('bot-form-chest-z').value = botCfg.chest ? (botCfg.chest.z !== undefined ? botCfg.chest.z : '') : '';

    const standCoords = botCfg.strategy ? botCfg.strategy.minerStandCoords : null;
    document.getElementById('bot-form-stand-x').value = standCoords ? (standCoords.x !== undefined ? standCoords.x : '') : '';
    document.getElementById('bot-form-stand-y').value = standCoords ? (standCoords.y !== undefined ? standCoords.y : '') : '';
    document.getElementById('bot-form-stand-z').value = standCoords ? (standCoords.z !== undefined ? standCoords.z : '') : '';

    const cobgen = botCfg.strategy ? botCfg.strategy.cobbleGenCoords : null;
    let cobgenStr = '';
    if (cobgen) {
      if (Array.isArray(cobgen)) {
        cobgenStr = cobgen.map(c => `${c.x},${c.y},${c.z}`).join('; ');
      } else if (cobgen.x !== undefined) {
        cobgenStr = `${cobgen.x},${cobgen.y},${cobgen.z}`;
      }
    }
    document.getElementById('bot-form-cobgen-list').value = cobgenStr;

    document.getElementById('bot-form-title').innerText = `👤 Edit MCMiner: ${botCfg.username}`;
    document.getElementById('bot-form-card').style.display = 'block';
  },

  async saveBotForm() {
    const idx = parseInt(document.getElementById('bot-form-index').value, 10);
    const username = document.getElementById('bot-form-username').value.trim();
    const password = document.getElementById('bot-form-password').value.trim();
    const proxyEnabled = document.getElementById('bot-form-proxy-enabled').value === 'true';
    const proxyUrl = document.getElementById('bot-form-proxy-url').value.trim();

    const joinCmd = document.getElementById('bot-form-join-cmd').value.trim();
    const islandCmd = document.getElementById('bot-form-island-cmd').value.trim();
    
    const obX = document.getElementById('bot-form-ob-x').value.trim();
    const obY = document.getElementById('bot-form-ob-y').value.trim();
    const obZ = document.getElementById('bot-form-ob-z').value.trim();
    
    const chestX = document.getElementById('bot-form-chest-x').value.trim();
    const chestY = document.getElementById('bot-form-chest-y').value.trim();
    const chestZ = document.getElementById('bot-form-chest-z').value.trim();
    
    const standX = document.getElementById('bot-form-stand-x').value.trim();
    const standY = document.getElementById('bot-form-stand-y').value.trim();
    const standZ = document.getElementById('bot-form-stand-z').value.trim();
    
    const cobgenStr = document.getElementById('bot-form-cobgen-list').value.trim();

    if (!username) return this.showToast('Username MCMiner wajib diisi', 'error');

    if (!this.config.bots) this.config.bots = [];

    const newBot = {
      username,
      password: password || undefined,
      proxy: {
        enabled: proxyEnabled,
        url: proxyUrl
      },
      enabled: true
    };

    if (joinCmd) {
      newBot.subserver = {
        autoJoin: true,
        joinCommand: joinCmd
      };
    }

    if (islandCmd) {
      newBot.island = {
        autoCreate: true,
        createCommand: islandCmd
      };
    }

    if (obX !== '' && obY !== '' && obZ !== '') {
      newBot.oneblock = {
        x: parseInt(obX, 10),
        y: parseInt(obY, 10),
        z: parseInt(obZ, 10)
      };
    }

    if (chestX !== '' && chestY !== '' && chestZ !== '') {
      newBot.chest = {
        x: parseInt(chestX, 10),
        y: parseInt(chestY, 10),
        z: parseInt(chestZ, 10)
      };
    }

    if (standX !== '' && standY !== '' && standZ !== '') {
      newBot.strategy = newBot.strategy || {};
      newBot.strategy.minerStandCoords = {
        x: parseInt(standX, 10),
        y: parseInt(standY, 10),
        z: parseInt(standZ, 10)
      };
    }

    if (cobgenStr) {
      newBot.strategy = newBot.strategy || {};
      newBot.strategy.cobbleGenCoords = cobgenStr.split(';').map(part => {
        const parts = part.trim().split(',');
        if (parts.length === 3) {
          return {
            x: parseInt(parts[0], 10),
            y: parseInt(parts[1], 10),
            z: parseInt(parts[2], 10)
          };
        }
        return null;
      }).filter(Boolean);
    }

    if (idx === -1) {
      this.config.bots.push(newBot);
      this.showToast('MCMiner berhasil ditambahkan', 'success');
    } else {
      this.config.bots[idx] = newBot;
      this.showToast('MCMiner berhasil diperbarui', 'success');
    }

    await this.postConfig();
    this.hideBotForm();
    this.renderBotsList();
  },

  async deleteBot(index) {
    if (!this.config || !this.config.bots || !this.config.bots[index]) return;
    const username = this.config.bots[index].username;
    if (confirm(`Apakah Anda yakin ingin menghapus MCMiner ${username}?`)) {
      this.config.bots.splice(index, 1);
      this.showToast(`MCMiner ${username} dihapus dari config`, 'success');
      await this.postConfig();
      this.renderBotsList();
    }
  },

  // ─── CONFIGURATION MANAGER ─────────────────────────────────────────────────
  _saveConfigToLocalStorage() {
    try {
      if (this.config) {
        localStorage.setItem('mc_bot_config_backup_v2', JSON.stringify(this.config));
      }
    } catch (_) {}
  },

  _loadConfigFromLocalStorage() {
    try {
      const raw = localStorage.getItem('mc_bot_config_backup_v2');
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return null;
  },

  async loadConfig() {
    try {
      const res = await fetch('/api/config');
      const serverConfig = await res.json();

      let backupConfig = this._loadConfigFromLocalStorage();
      
      // Migration fallback from old key to prevent data loss
      if (!backupConfig) {
        try {
          const oldRaw = localStorage.getItem('mc_bot_extra_bots');
          if (oldRaw) {
            const oldBots = JSON.parse(oldRaw);
            if (oldBots && Array.isArray(oldBots) && oldBots.length > 0) {
              backupConfig = Object.assign({}, serverConfig, { bots: oldBots });
              console.log('[Migration] Migrated bots list from old localStorage key.');
            }
          }
        } catch (_) {}
      }

      if (backupConfig) {
        // Restore backup if the server lost configuration (e.g., container restarted)
        const serverHasNoBots = !serverConfig.bots || serverConfig.bots.length === 0;
        const backupHasBots = backupConfig.bots && backupConfig.bots.length > 0;
        
        // Check if global coordinates were reset to default (159000) but backup has the user's custom coordinates
        const serverCoordsReset = serverConfig.oneblock && serverConfig.oneblock.x === 159000 && backupConfig.oneblock && backupConfig.oneblock.x !== 159000;

        if ((serverHasNoBots && backupHasBots) || serverCoordsReset) {
          this.config = backupConfig;
          // Sync restored config back to server
          await fetch('/api/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(this.config)
          });
          this.showToast('Konfigurasi lengkap dipulihkan dari backup lokal browser ✅', 'success');
        } else {
          // If server config is intact or holds newer data, merge custom bots not present on server
          if (backupConfig.bots && Array.isArray(backupConfig.bots)) {
            if (!serverConfig.bots) serverConfig.bots = [];
            const serverUsernames = serverConfig.bots.map(b => b.username);
            const missing = backupConfig.bots.filter(b => !serverUsernames.includes(b.username));
            if (missing.length > 0) {
              serverConfig.bots = [...serverConfig.bots, ...missing];
              await fetch('/api/config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(serverConfig)
              });
            }
          }
          this.config = serverConfig;
          this._saveConfigToLocalStorage();
        }
      } else {
        this.config = serverConfig;
        this._saveConfigToLocalStorage();
      }

      this.renderConfigForm();
      this.renderFeaturesGrid();
      this.renderPricingTable();
      this.updateBotSelector();
      this.renderBotsList();
      this.loadFloorSettingsIntoForm();
    } catch (e) {
      this.showToast('Gagal memuat config.json', 'error');
    }
  },

  renderConfigForm() {
    if (!this.config) return;

    const botList = this.config.bots || [];
    const botIdx = botList.findIndex(b => b.username === this.selectedBotUsername);
    const isCustom = botIdx !== -1;
    const targetObj = isCustom ? this.config.bots[botIdx] : this.config;

    // Load inputs
    document.getElementById('cfg-host').value = this.config.server.host;
    document.getElementById('cfg-port').value = this.config.server.port;
    document.getElementById('cfg-username').value = isCustom ? (targetObj.username || '') : this.config.server.username;
    document.getElementById('cfg-owner').value = this.config.server.ownerUsername || '';
    
    // Password
    const passwordVal = isCustom ? (targetObj.password || '') : (this.config.authSystem.password || '');
    document.getElementById('cfg-password').value = passwordVal;
    document.getElementById('cfg-login-cmd').value = this.config.authSystem.loginCommand || '';

    // Proxy options
    const proxyObj = isCustom ? (targetObj.proxy || {}) : (this.config.proxy || {});
    document.getElementById('cfg-proxy-enabled').value = proxyObj.enabled !== undefined ? String(proxyObj.enabled) : 'false';
    document.getElementById('cfg-proxy-url').value = proxyObj.url || '';

    // Strategy
    const strategyObj = isCustom ? (targetObj.strategy || {}) : (this.config.strategy || {});
    document.getElementById('cfg-inv-threshold').value = strategyObj.inventoryFullnessThresholdPercent !== undefined ? strategyObj.inventoryFullnessThresholdPercent : (this.config.strategy.inventoryFullnessThresholdPercent || 80);
    document.getElementById('cfg-min-delay').value = strategyObj.minMiningDelayMs !== undefined ? strategyObj.minMiningDelayMs : (this.config.strategy.minMiningDelayMs || 120);
    document.getElementById('cfg-max-delay').value = strategyObj.maxMiningDelayMs !== undefined ? strategyObj.maxMiningDelayMs : (this.config.strategy.maxMiningDelayMs || 320);

    // Coordinates
    const obObj = isCustom ? (targetObj.oneblock || {}) : (this.config.oneblock || {});
    document.getElementById('cfg-ob-x').value = obObj.x !== undefined ? obObj.x : '';
    document.getElementById('cfg-ob-y').value = obObj.y !== undefined ? obObj.y : '';
    document.getElementById('cfg-ob-z').value = obObj.z !== undefined ? obObj.z : '';

    const chestObj = isCustom ? (targetObj.chest || {}) : (this.config.chest || {});
    document.getElementById('cfg-chest-x').value = chestObj.x !== undefined ? chestObj.x : '';
    document.getElementById('cfg-chest-y').value = chestObj.y !== undefined ? chestObj.y : '';
    document.getElementById('cfg-chest-z').value = chestObj.z !== undefined ? chestObj.z : '';

    const cobgen = strategyObj.cobbleGenCoords;
    if (cobgen) {
      if (Array.isArray(cobgen)) {
        document.getElementById('cfg-cobgen-list').value = cobgen.map(c => `${c.x},${c.y},${c.z}`).join('; ');
      } else if (cobgen.x !== undefined) {
        document.getElementById('cfg-cobgen-list').value = `${cobgen.x},${cobgen.y},${cobgen.z}`;
      } else {
        document.getElementById('cfg-cobgen-list').value = '';
      }
    } else {
      document.getElementById('cfg-cobgen-list').value = '';
    }

    const standCoords = strategyObj.minerStandCoords;
    document.getElementById('cfg-stand-x').value = standCoords ? (standCoords.x !== undefined ? standCoords.x : '') : '';
    document.getElementById('cfg-stand-y').value = standCoords ? (standCoords.y !== undefined ? standCoords.y : '') : '';
    document.getElementById('cfg-stand-z').value = standCoords ? (standCoords.z !== undefined ? standCoords.z : '') : '';

    // Subserver
    const subserverObj = isCustom ? (targetObj.subserver || {}) : (this.config.subserver || {});
    document.getElementById('cfg-join-cmd').value = subserverObj.joinCommand || (this.config.subserver.joinCommand || '');
    document.getElementById('cfg-join-delay').value = subserverObj.delayAfterLoginMs !== undefined ? subserverObj.delayAfterLoginMs : (this.config.subserver.delayAfterLoginMs || 3000);

    // Update copyable JSON block
    const textarea = document.getElementById('cfg-json-output');
    if (textarea) {
      textarea.value = JSON.stringify(this.config, null, 2);
    }
  },

  async saveConfig() {
    if (!this.config) return;

    const botList = this.config.bots || [];
    const botIdx = botList.findIndex(b => b.username === this.selectedBotUsername);
    const isCustom = botIdx !== -1;
    const targetObj = isCustom ? this.config.bots[botIdx] : this.config;

    if (isCustom) {
      targetObj.username = document.getElementById('cfg-username').value.trim();
      const pass = document.getElementById('cfg-password').value.trim();
      if (pass) targetObj.password = pass;
      
      targetObj.proxy = {
        enabled: document.getElementById('cfg-proxy-enabled').value === 'true',
        url: document.getElementById('cfg-proxy-url').value.trim()
      };

      targetObj.strategy = targetObj.strategy || {};
      targetObj.strategy.inventoryFullnessThresholdPercent = parseInt(document.getElementById('cfg-inv-threshold').value, 10);
      targetObj.strategy.minMiningDelayMs = parseInt(document.getElementById('cfg-min-delay').value, 10);
      targetObj.strategy.maxMiningDelayMs = parseInt(document.getElementById('cfg-max-delay').value, 10);

      const obX = document.getElementById('cfg-ob-x').value;
      const obY = document.getElementById('cfg-ob-y').value;
      const obZ = document.getElementById('cfg-ob-z').value;
      if (obX !== '' && obY !== '' && obZ !== '') {
        targetObj.oneblock = { x: parseFloat(obX), y: parseFloat(obY), z: parseFloat(obZ) };
      }

      const chestX = document.getElementById('cfg-chest-x').value;
      const chestY = document.getElementById('cfg-chest-y').value;
      const chestZ = document.getElementById('cfg-chest-z').value;
      if (chestX !== '' && chestY !== '' && chestZ !== '') {
        targetObj.chest = { x: parseFloat(chestX), y: parseFloat(chestY), z: parseFloat(chestZ) };
      }

      const cobgenRaw = document.getElementById('cfg-cobgen-list').value.trim();
      if (cobgenRaw) {
        const parts = cobgenRaw.split(';').map(p => p.trim()).filter(p => p.length > 0);
        const coords = parts.map(part => {
          const xy = part.split(',').map(n => parseFloat(n.trim()));
          if (xy.length === 3 && xy.every(n => !isNaN(n))) {
            return { x: xy[0], y: xy[1], z: xy[2] };
          }
          return null;
        }).filter(c => c !== null);
        targetObj.strategy.cobbleGenCoords = coords;
      } else {
        targetObj.strategy.cobbleGenCoords = null;
      }

      const standX = document.getElementById('cfg-stand-x').value;
      const standY = document.getElementById('cfg-stand-y').value;
      const standZ = document.getElementById('cfg-stand-z').value;
      if (standX !== '' && standY !== '' && standZ !== '') {
        targetObj.strategy.minerStandCoords = { x: parseFloat(standX), y: parseFloat(standY), z: parseFloat(standZ) };
      } else {
        targetObj.strategy.minerStandCoords = null;
      }

      targetObj.subserver = targetObj.subserver || {};
      targetObj.subserver.joinCommand = document.getElementById('cfg-join-cmd').value.trim();
      targetObj.subserver.delayAfterLoginMs = parseInt(document.getElementById('cfg-join-delay').value, 10);

    } else {
      // Edit global template config
      this.config.server.host = document.getElementById('cfg-host').value;
      this.config.server.port = parseInt(document.getElementById('cfg-port').value, 10);
      this.config.server.username = document.getElementById('cfg-username').value;
      this.config.server.ownerUsername = document.getElementById('cfg-owner').value;
      this.config.authSystem.password = document.getElementById('cfg-password').value;
      this.config.authSystem.loginCommand = document.getElementById('cfg-login-cmd').value;
      
      if (!this.config.proxy) this.config.proxy = {};
      this.config.proxy.enabled = document.getElementById('cfg-proxy-enabled').value === 'true';
      this.config.proxy.url = document.getElementById('cfg-proxy-url').value.trim();

      this.config.strategy.inventoryFullnessThresholdPercent = parseInt(document.getElementById('cfg-inv-threshold').value, 10);
      this.config.strategy.minMiningDelayMs = parseInt(document.getElementById('cfg-min-delay').value, 10);
      this.config.strategy.maxMiningDelayMs = parseInt(document.getElementById('cfg-max-delay').value, 10);
      
      this.config.oneblock.x = parseFloat(document.getElementById('cfg-ob-x').value);
      this.config.oneblock.y = parseFloat(document.getElementById('cfg-ob-y').value);
      this.config.oneblock.z = parseFloat(document.getElementById('cfg-ob-z').value);
      
      this.config.chest.x = parseFloat(document.getElementById('cfg-chest-x').value);
      this.config.chest.y = parseFloat(document.getElementById('cfg-chest-y').value);
      this.config.chest.z = parseFloat(document.getElementById('cfg-chest-z').value);

      const cobgenRaw = document.getElementById('cfg-cobgen-list').value.trim();
      if (cobgenRaw) {
        const parts = cobgenRaw.split(';').map(p => p.trim()).filter(p => p.length > 0);
        const coords = parts.map(part => {
          const xy = part.split(',').map(n => parseFloat(n.trim()));
          if (xy.length === 3 && xy.every(n => !isNaN(n))) {
            return { x: xy[0], y: xy[1], z: xy[2] };
          }
          return null;
        }).filter(c => c !== null);

        if (coords.length > 1) {
          this.config.strategy.cobbleGenCoords = coords;
        } else if (coords.length === 1) {
          this.config.strategy.cobbleGenCoords = coords[0];
        } else {
          this.config.strategy.cobbleGenCoords = null;
        }
      } else {
        this.config.strategy.cobbleGenCoords = null;
      }

      const standX = document.getElementById('cfg-stand-x').value;
      const standY = document.getElementById('cfg-stand-y').value;
      const standZ = document.getElementById('cfg-stand-z').value;
      if (standX !== '' && standY !== '' && standZ !== '') {
        this.config.strategy.minerStandCoords = {
          x: parseFloat(standX),
          y: parseFloat(standY),
          z: parseFloat(standZ)
        };
      } else {
        this.config.strategy.minerStandCoords = null;
      }

      this.config.subserver.joinCommand = document.getElementById('cfg-join-cmd').value;
      this.config.subserver.delayAfterLoginMs = parseInt(document.getElementById('cfg-join-delay').value, 10);
    }

    await this.postConfig();
  },

  async saveConfigAndRestart() {
    await this.saveConfig();
    await this.restartBot();
  },

  async autoDetectCoordinates() {
    if (!this.selectedBotUsername) return this.showToast('Pilih MCMiner aktif terlebih dahulu', 'error');
    this.showToast(`Mendeteksi koordinat pulau dari MCMiner ${this.selectedBotUsername}...`, 'info');
    const btn = document.getElementById('btn-autodetect');
    if (btn) {
      btn.classList.add('btn-loading');
      btn.disabled = true;
    }
    try {
      const res = await fetch(`/api/detect-coordinates?username=${this.selectedBotUsername}`);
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
    } finally {
      if (btn) {
        btn.classList.remove('btn-loading');
        btn.disabled = false;
      }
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
      // Always sync config to localStorage after any save
      this._saveConfigToLocalStorage();

      // Update copyable JSON block
      const textarea = document.getElementById('cfg-json-output');
      if (textarea) {
        textarea.value = JSON.stringify(this.config, null, 2);
      }

      if (data.ok) {
        this.showToast('Config berhasil disimpan', 'success');
      } else {
        this.showToast(`Gagal menyimpan config: ${data.error}`, 'error');
      }
    } catch (e) {
      this.showToast('Gagal terhubung ke server', 'error');
    }
  },

  copyConfigJson() {
    const textarea = document.getElementById('cfg-json-output');
    if (!textarea || !textarea.value) {
      return this.showToast('Tidak ada data konfigurasi untuk disalin', 'error');
    }
    navigator.clipboard.writeText(textarea.value)
      .then(() => {
        this.showToast('JSON Konfigurasi berhasil disalin ke clipboard! ✅', 'success');
      })
      .catch(err => {
        this.showToast('Gagal menyalin otomatis. Silakan salin teks secara manual.', 'error');
      });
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
      { key: 'strategy.autoReply', name: 'Auto Chat Reply', desc: 'Membalas chat mention ("bagas", "ganteng") atau PM secara otomatis.' },
      { key: 'strategy.autoManageInventory', name: 'Auto Manage Inventory', desc: 'Otomatis membersihkan tas (menjual, membuang sampah, memindahkan ke chest) saat tas penuh.' },
      { key: 'strategy.autoCraft', name: 'Auto Crafting', desc: 'Membuat Crafting Table, Furnace, Chest, dan Tool cadangan secara otomatis.' },
      { key: 'strategy.autoPlace', name: 'Auto Placement', desc: 'Menempatkan Chest, Furnace, dan Crafting Table secara otomatis saat dibutuhkan.' },
      { key: 'strategy.autoSmelt', name: 'Auto Smelting', desc: 'Membakar raw ores (besi, emas, tembaga) menggunakan Furnace terdekat secara otomatis.' },
      { key: 'strategy.bypassIsOnIslandCheck', name: 'Bypass Island Verification', desc: 'Langsung mulai mining tanpa menunggu status pulau terdeteksi dari chat.' },
      { key: 'strategy.farmMode', name: 'Cobble Generator Mode', desc: 'Gunakan mode generator cobblestone/batu biasa (bukan OneBlock).' },
      { key: 'strategy.disablePositionLock', name: 'Disable Position Lock (Piston Push)', desc: 'Matikan kunci posisi berdiri agar bot bisa didorong oleh piston tanpa memaksa jalan kembali.' },
      { key: 'floorPlacer.enabled', name: 'Auto Floor Placer', desc: 'Membangun lantai/platform di sekitar OneBlock secara otomatis menggunakan blok dari chest.' }
    ];

    const botList = this.config.bots || [];
    const botIdx = botList.findIndex(b => b.username === this.selectedBotUsername);
    const botCfg = (botIdx !== -1) ? this.config.bots[botIdx] : null;

    features.forEach(f => {
      let val;
      const pathKeys = f.key.split('.');
      
      let currentVal = undefined;
      if (botCfg) {
        currentVal = pathKeys.reduce((o, i) => (o && o[i] !== undefined) ? o[i] : undefined, botCfg);
      }
      if (currentVal === undefined) {
        currentVal = pathKeys.reduce((o, i) => (o && o[i] !== undefined) ? o[i] : undefined, this.config);
      }

      if (f.key === 'strategy.farmMode') {
        val = currentVal === 'COBBLE_GEN';
      } else {
        val = currentVal !== false;
      }
      
      const item = document.createElement('div');
      item.className = 'feature-item';
      item.innerHTML = `
        <div class="feature-info">
          <div class="feature-name">${f.name}</div>
          <div class="feature-desc">${f.desc}</div>
        </div>
        <div class="toggle-wrap" style="align-self: center;">
          <label class="switch-label">
            <input type="checkbox" class="switch-input" id="feature-${f.key.replace(/\./g, '-')}" ${val ? 'checked' : ''} />
          </label>
        </div>
      `;
      grid.appendChild(item);
    });
  },

  async saveFeatures() {
    if (!this.config) return;
    
    const botList = this.config.bots || [];
    const botIdx = botList.findIndex(b => b.username === this.selectedBotUsername);
    const targetObj = (botIdx !== -1) ? this.config.bots[botIdx] : this.config;
    
    if (botIdx !== -1) {
      if (!targetObj.strategy) targetObj.strategy = {};
      if (!targetObj.floorPlacer) targetObj.floorPlacer = {};
    }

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
      { key: 'strategy.autoReply', elemId: 'feature-strategy-autoReply' },
      { key: 'strategy.autoManageInventory', elemId: 'feature-strategy-autoManageInventory' },
      { key: 'strategy.autoCraft', elemId: 'feature-strategy-autoCraft' },
      { key: 'strategy.autoPlace', elemId: 'feature-strategy-autoPlace' },
      { key: 'strategy.autoSmelt', elemId: 'feature-strategy-autoSmelt' },
      { key: 'strategy.bypassIsOnIslandCheck', elemId: 'feature-strategy-bypassIsOnIslandCheck' },
      { key: 'strategy.farmMode', elemId: 'feature-strategy-farmMode' },
      { key: 'strategy.disablePositionLock', elemId: 'feature-strategy-disablePositionLock' },
      { key: 'floorPlacer.enabled', elemId: 'feature-floorPlacer-enabled' }
    ];

    toggles.forEach(t => {
      const isChecked = document.getElementById(t.elemId).checked;
      
      const pathKeys = t.key.split('.');
      if (t.key === 'strategy.farmMode') {
        if (botIdx !== -1) {
          targetObj.strategy.farmMode = isChecked ? 'COBBLE_GEN' : 'ONEBLOCK';
        } else {
          this.config.strategy.farmMode = isChecked ? 'COBBLE_GEN' : 'ONEBLOCK';
        }
      } else {
        if (pathKeys.length === 2) {
          if (botIdx !== -1) {
            if (!targetObj[pathKeys[0]]) targetObj[pathKeys[0]] = {};
            targetObj[pathKeys[0]][pathKeys[1]] = isChecked;
          } else {
            if (!this.config[pathKeys[0]]) this.config[pathKeys[0]] = {};
            this.config[pathKeys[0]][pathKeys[1]] = isChecked;
          }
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
    line.setAttribute('data-bot', entry.botName || '');

    // Parse category format e.g. [Miner] Blabla
    const categoryMatch = entry.text.match(/^\[(.*?)\]/);
    const catClass = categoryMatch ? this.getCategoryClass(categoryMatch[1]) : 'log-default';
    
    line.innerHTML = `<span class="log-ts">[${tsStr}]</span><span class="${catClass}">${entry.text}</span>`;
    
    // Terminal appends
    terminal.appendChild(line);

    // Keep terminal size in check
    if (terminal.children.length > 500) terminal.firstChild.remove();
    
    // Only add to log preview if it belongs to selected bot or is system-wide log
    if (!entry.botName || entry.botName === this.selectedBotUsername) {
      const prevLine = document.createElement('div');
      prevLine.innerText = `[${tsStr}] ${entry.text}`;
      preview.appendChild(prevLine);
      if (preview.children.length > 10) preview.firstChild.remove();
    }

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
      const lineBot = line.getAttribute('data-bot');
      const matchesBot = !lineBot || !this.selectedBotUsername || lineBot === this.selectedBotUsername;
      
      if (!matchesBot) {
        line.classList.add('hidden');
        return;
      }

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
    const gridCard = document.getElementById('inventory-grid-card');
    const grid = document.getElementById('minecraft-inventory-grid');
    if (!tbody) return;

    if (!this.botStatus.running || !this.botStatus.inventory || !this.botStatus.inventory.items || this.botStatus.inventory.items.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" class="table-loading">Tas kosong atau bot offline.</td></tr>`;
      if (gridCard) gridCard.style.display = 'none';
      return;
    }

    // 1. Render Table List
    tbody.innerHTML = '';
    this.botStatus.inventory.items.forEach(item => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="font-family: var(--font-mono); font-weight: bold; color: var(--accent);">${item.slot}</td>
        <td style="font-weight: 600;">${item.displayName} <span style="font-size: 0.8rem; color: #888; font-family: var(--font-mono);">(${item.name})</span></td>
        <td><span class="badge" style="background: rgba(46, 204, 113, 0.15); color: var(--accent); padding: 2px 8px; border-radius: 4px; font-weight: bold;">${item.count}</span></td>
        <td>
          <button class="btn btn-sm" onclick="App.dropItem(${item.slot})" style="background: rgba(239, 68, 68, 0.1); color: var(--danger); border: 1px solid rgba(239, 68, 68, 0.2); padding: 4px 8px;" title="Buang stack item ini">🗑 Drop Stack</button>
        </td>
      `;
      tbody.appendChild(tr);
    });

    // 2. Render 9x4 Visual Minecraft Grid
    if (gridCard && grid) {
      gridCard.style.display = 'block';
      grid.innerHTML = '';
      
      const itemMap = {};
      this.botStatus.inventory.items.forEach(item => {
        itemMap[item.slot] = item;
      });
      
      for (let slot = 9; slot <= 44; slot++) {
        const item = itemMap[slot];
        const slotEl = document.createElement('div');
        slotEl.className = 'inventory-slot';
        
        if (item) {
          const shortName = item.displayName.substring(0, 3).toUpperCase();
          let colorClass = '';
          if (item.name.includes('diamond')) colorClass = 'slot-diamond';
          else if (item.name.includes('emerald')) colorClass = 'slot-emerald';
          else if (item.name.includes('gold')) colorClass = 'slot-gold';
          else if (item.name.includes('iron')) colorClass = 'slot-iron';
          else if (item.name.includes('coal')) colorClass = 'slot-coal';
          else if (item.name.includes('pickaxe') || item.name.includes('axe') || item.name.includes('shovel')) colorClass = 'slot-pickaxe';
          
          slotEl.innerHTML = `
            <div class="slot-item-text ${colorClass}">${shortName}</div>
            <div class="slot-count">${item.count > 1 ? item.count : ''}</div>
          `;
          slotEl.title = `${item.displayName} (${item.name})\nSlot: ${slot}\nJumlah: ${item.count}\nKlik untuk membuang (drop)`;
          slotEl.style.cursor = 'pointer';
          slotEl.onclick = () => {
            if (confirm(`Buang ${item.count}x ${item.displayName}?`)) {
              App.dropItem(slot);
            }
          };
        } else {
          slotEl.innerHTML = '<span style="color:var(--text-muted); font-size:10px;">-</span>';
          slotEl.title = `Slot ${slot} (Kosong)`;
        }
        grid.appendChild(slotEl);
      }
    }
  },

  renderOfflineInventory() {
    const tbody = document.getElementById('inventory-tbody');
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="4" class="table-loading">Bot sedang offline.</td></tr>`;
    }
    const gridCard = document.getElementById('inventory-grid-card');
    if (gridCard) gridCard.style.display = 'none';
  },

  async refreshInventory() {
    const btn = document.getElementById('btn-inventory-refresh');
    if (btn) {
      btn.classList.add('btn-loading');
      btn.disabled = true;
    }
    this.showToast('Menyegarkan inventori...', 'info');
    try {
      const res = await fetch('/api/status');
      const data = await res.json();
      
      this.botsStatus = data.bots || [];
      const activeBotStatus = this.botsStatus.find(b => b.username === this.selectedBotUsername);
      if (activeBotStatus) {
        this.botStatus = activeBotStatus;
        this.renderStatus();
      } else {
        this.showToast('Gagal menyegarkan status inventori: MCMiner offline', 'error');
      }
    } catch (e) {
      this.showToast('Gagal menyegarkan status inventori', 'error');
    } finally {
      if (btn) {
        btn.classList.remove('btn-loading');
        btn.disabled = false;
      }
    }
  },

  async dropItem(slot) {
    if (!this.selectedBotUsername) return this.showToast('Pilih MCMiner aktif', 'error');
    this.showToast(`Membuang item di slot ${slot} untuk ${this.selectedBotUsername}...`, 'info');
    try {
      const res = await fetch('/api/inventory/drop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: this.selectedBotUsername, slot })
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
    if (!this.selectedBotUsername) return this.showToast('Pilih MCMiner aktif', 'error');
    const input = document.getElementById('chat-input');
    const msg = input.value.trim();
    if (!msg) return;

    this.showToast(`Mengirim pesan sebagai ${this.selectedBotUsername}...`, 'info');
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: this.selectedBotUsername, message: msg })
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
    if (!this.selectedBotUsername) return this.showToast('Pilih MCMiner aktif', 'error');
    this.showToast(`Mengirim perintah teleport /is untuk ${this.selectedBotUsername}...`, 'info');
    try {
      const res = await fetch('/api/action/warp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: this.selectedBotUsername })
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
