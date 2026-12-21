(function () {
  'use strict';

  const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  if (tg) {
    tg.ready();
    tg.expand();
    if (tg.setHeaderColor) tg.setHeaderColor('#090F1E');
    if (tg.setBackgroundColor) tg.setBackgroundColor('#090F1E');
  }

  const store = new window.LedgerStore();

  const MONTH_NAMES = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
  ];
  const MONTH_SHORT = [
    'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
    'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
  ];

  const EXPENSE_CATEGORIES = [
    { id: 'makan', label: 'Makan & Kopi' },
    { id: 'kost', label: 'Kost & Rumah' },
    { id: 'gym', label: 'Gym & Sehat' },
    { id: 'langganan', label: 'Langganan' },
    { id: 'warung', label: 'Kulakan Warung' },
    { id: 'ops', label: 'Ops & Alat' },
    { id: 'transport', label: 'Transport' },
    { id: 'lainnya', label: 'Lainnya' },
  ];

  const INCOME_CATEGORIES = [
    { id: 'gaji', label: 'Gaji' },
    { id: 'omzet_warung', label: 'Omzet Warung' },
    { id: 'proyek', label: 'Proyek / Freelance' },
    { id: 'bot', label: 'Hasil Bot' },
    { id: 'pemasukan', label: 'Lainnya' },
  ];

  const BILL_CATEGORIES = [
    { id: 'kost', label: 'Kost & Rumah' },
    { id: 'gym', label: 'Gym & Sehat' },
    { id: 'langganan', label: 'Langganan' },
    { id: 'ops', label: 'Ops & Server' },
    { id: 'warung', label: 'Warung' },
    { id: 'lainnya', label: 'Lainnya' },
  ];

  const CATEGORY_LABELS = {};
  [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES, ...BILL_CATEGORIES].forEach((c) => {
    CATEGORY_LABELS[c.id] = c.label;
  });
  CATEGORY_LABELS.transfer = 'Transfer';
  CATEGORY_LABELS.penyesuaian = 'Penyesuaian';

  const ACCOUNT_LABELS = { personal: 'Personal', warung: 'Warung', ops: 'Ops', bot: 'Bot' };

  const ui = {
    month: '',
    summary: null,
    filterType: 'all',
    filterAccount: 'all',
    txForm: { type: 'expense', currency: 'IDR', account: 'personal', toAccount: 'warung', category: 'makan' },
    billForm: { cycle: 'monthly', account: 'personal', category: 'langganan' },
    payBillAccount: 'personal',
    adjustAccount: 'personal',
    selectedTxId: null,
  };

  function haptic(kind = 'light') {
    try {
      if (tg && tg.HapticFeedback) {
        if (kind === 'success') tg.HapticFeedback.notificationOccurred('success');
        else tg.HapticFeedback.impactOccurred(kind);
      }
    } catch {}
  }

  function formatIdr(val, withSign = false) {
    const num = Math.round(Number(val) || 0);
    const sign = withSign ? (num > 0 ? '+' : num < 0 ? '-' : '') : num < 0 ? '-' : '';
    return `${sign}Rp ${Math.abs(num).toLocaleString('id-ID')}`;
  }

  function formatOrig(amount, currency) {
    if (currency === 'IDR') return formatIdr(amount);
    const num = Number(amount);
    return `${currency} ${Number.isInteger(num) ? num.toLocaleString('en-US') : num.toFixed(2)}`;
  }

  function formatMonthLabel(ym) {
    if (!ym) return '-';
    const [y, m] = ym.split('-').map(Number);
    return `${MONTH_NAMES[m - 1]} ${y}`;
  }

  function shiftMonth(ym, delta) {
    const [y, m] = ym.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  function parseNumeric(str, allowDecimal = false) {
    const clean = String(str || '').trim();
    if (!clean) return 0;
    if (!allowDecimal) return Number(clean.replace(/[^\d]/g, '')) || 0;
    return Number(clean.replace(/,/g, '.').replace(/[^\d.]/g, '')) || 0;
  }

  function formatIntegerInput(el) {
    const num = parseNumeric(el.value, false);
    el.value = num ? num.toLocaleString('id-ID') : '';
  }

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatDateHeading(isoDate, todayIso) {
    if (isoDate === todayIso) return 'Hari ini';
    const [y, m, d] = isoDate.split('-').map(Number);
    return `${d} ${MONTH_SHORT[m - 1]} ${y}`;
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2500);
  }

  function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
  function closeModal(id) { document.getElementById(id).classList.add('hidden'); }

  function renderPills(containerId, items, activeVal, onPick) {
    const el = document.getElementById(containerId);
    el.innerHTML = items
      .map(
        (i) =>
          `<button type="button" class="pick-pill ${i.id === activeVal ? 'active' : ''}" data-val="${esc(i.id)}">${esc(i.label)}</button>`
      )
      .join('');
    el.querySelectorAll('.pick-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        onPick(btn.dataset.val);
        renderPills(containerId, items, btn.dataset.val, onPick);
      });
    });
  }

  function getAccountItems() {
    return store.accounts.map((a) => ({ id: a.code, label: a.name }));
  }

  function getDueBadge(bill) {
    if (bill.isPaid) return `<span class="badge paid">Lunas ${bill.cycle === 'yearly' ? bill.periodKey : 'bulan ini'}</span>`;
    if (bill.isOverdue) return `<span class="badge overdue">Lewat ${Math.abs(bill.daysUntil)} hari</span>`;
    if (bill.daysUntil === 0) return `<span class="badge due">Jatuh tempo hari ini</span>`;
    if (bill.daysUntil <= 7) return `<span class="badge due">${bill.daysUntil} hari lagi</span>`;
    const dueLabel =
      bill.cycle === 'yearly'
        ? `${bill.day_of_month} ${MONTH_SHORT[(bill.month_of_year || 1) - 1]}`
        : `Tgl ${bill.day_of_month}`;
    return `<span class="badge">${dueLabel}</span>`;
  }

  function renderBillRow(bill, compact = false) {
    const cycleBadge =
      bill.cycle === 'yearly' ? `<span class="badge yearly">Tahunan</span>` : `<span class="badge monthly">Bulanan</span>`;
    const origNote =
      bill.currency_orig !== 'IDR'
        ? `${formatOrig(bill.amount_orig, bill.currency_orig)} &middot; ~${formatIdr(bill.estimated_idr)}`
        : formatIdr(bill.estimated_idr);
    const perMonthHint =
      bill.cycle === 'yearly' ? `<span class="row-sub-amount">~${formatIdr(bill.monthly_equivalent_idr)}/bln</span>` : '';

    return `
      <div class="row-card">
        <div class="row-main">
          <div class="row-title">${esc(bill.name)}</div>
          <div class="row-meta">
            ${cycleBadge}
            ${getDueBadge(bill)}
            <span class="badge">${esc(ACCOUNT_LABELS[bill.account_code] || bill.account_code)}</span>
          </div>
          <div class="row-meta" style="margin-top:5px;">
            <strong style="color:#E2E8F0">${origNote}</strong>
            ${perMonthHint}
          </div>
        </div>
        <div class="bill-actions">
          ${!compact ? `<button type="button" class="btn-edit-mini" data-edit-bill="${bill.id}">Ubah</button>` : ''}
          ${!bill.isPaid ? `<button type="button" class="btn-pay" data-pay-bill="${bill.id}">Bayar</button>` : ''}
        </div>
      </div>
    `;
  }

  function bindBillActions(root) {
    root.querySelectorAll('[data-pay-bill]').forEach((b) =>
      b.addEventListener('click', () => openPayBillModal(Number(b.dataset.payBill)))
    );
    root.querySelectorAll('[data-edit-bill]').forEach((b) =>
      b.addEventListener('click', () => openBillModal(Number(b.dataset.editBill)))
    );
  }

  function renderTxRow(tx) {
    let sign = '-';
    let cls = 'expense';
    if (tx.type === 'income') { sign = '+'; cls = 'income'; }
    else if (tx.type === 'transfer_in') { sign = '+'; cls = 'transfer'; }
    else if (tx.type === 'transfer_out') { sign = '-'; cls = 'transfer'; }
    else if (tx.type === 'adjust') { sign = tx.amount_idr >= 0 ? '+' : '-'; cls = 'adjust'; }

    const title = tx.note || CATEGORY_LABELS[tx.category] || 'Transaksi';
    const curSub =
      tx.currency_orig && tx.currency_orig !== 'IDR'
        ? `<span class="row-sub-amount">${esc(formatOrig(tx.amount_orig, tx.currency_orig))}</span>`
        : '';

    return `
      <div class="row-card clickable" data-tx-id="${tx.id}">
        <div class="row-main">
          <div class="row-title">${esc(title)}</div>
          <div class="row-meta">
            <span class="badge">${esc(ACCOUNT_LABELS[tx.account_code] || tx.account_code)}</span>
            <span>${esc(CATEGORY_LABELS[tx.category] || tx.category)}</span>
          </div>
        </div>
        <div class="row-right">
          <div class="tx-amount ${cls}">${sign}${formatIdr(Math.abs(tx.amount_idr))}</div>
          ${curSub}
        </div>
      </div>
    `;
  }

  function bindTxClicks(root) {
    root.querySelectorAll('[data-tx-id]').forEach((el) =>
      el.addEventListener('click', () => openTxDetailModal(Number(el.dataset.txId)))
    );
  }

  function renderAll() {
    const s = store.getSummary(ui.month || undefined);
    ui.summary = s;
    ui.month = s.month;

    const pill = document.getElementById('syncPill');
    if (store.mode === 'telegram_cloud') {
      pill.textContent = 'Cloud Telegram';
      pill.classList.add('cloud');
    } else {
      pill.textContent = 'Mode Browser';
      pill.classList.remove('cloud');
    }

    // Home
    document.getElementById('currentMonthLabel').textContent = formatMonthLabel(s.month);
    document.getElementById('totalBalance').textContent = formatIdr(s.totalBalanceIdr);
    document.getElementById('monthIncome').textContent = formatIdr(s.monthIncomeIdr);
    document.getElementById('monthExpense').textContent = formatIdr(s.monthExpenseIdr);

    const ratioFill = document.getElementById('ratioFill');
    const ratioCaption = document.getElementById('ratioCaption');
    if (s.monthIncomeIdr > 0) {
      const pct = Math.min(100, Math.round((s.monthExpenseIdr / s.monthIncomeIdr) * 100));
      ratioFill.style.width = `${pct}%`;
      ratioCaption.textContent =
        s.monthNetIdr >= 0
          ? `Surplus ${formatIdr(s.monthNetIdr)} (${pct}% pemasukan terpakai)`
          : `Defisit ${formatIdr(Math.abs(s.monthNetIdr))} bulan ini`;
    } else if (s.monthExpenseIdr > 0) {
      ratioFill.style.width = '100%';
      ratioCaption.textContent = 'Belum ada pemasukan tercatat bulan ini';
    } else {
      ratioFill.style.width = '0%';
      ratioCaption.textContent = 'Belum ada arus kas bulan ini';
    }

    const accGrid = document.getElementById('accountsGrid');
    accGrid.innerHTML = s.accounts
      .map(
        (acc) => `
          <button type="button" class="account-card" data-acc="${esc(acc.code)}">
            <div class="acc-top">
              <span class="acc-dot" style="background:${esc(acc.color)}"></span>
              <span class="acc-name">${esc(acc.name)}</span>
            </div>
            <div class="acc-bal">${formatIdr(acc.balance_idr)}</div>
          </button>
        `
      )
      .join('');
    accGrid.querySelectorAll('.account-card').forEach((card) =>
      card.addEventListener('click', () => openAdjustModal(card.dataset.acc))
    );

    const upEl = document.getElementById('upcomingBillsList');
    upEl.innerHTML = s.upcomingBills.length
      ? s.upcomingBills.slice(0, 4).map((b) => renderBillRow(b, true)).join('')
      : `<div class="empty-box">Belum ada tagihan rutin aktif.<br/>Tambahkan Kost, Gym, atau Whoop di tab <strong>Rutin</strong>.</div>`;
    bindBillActions(upEl);

    const recEl = document.getElementById('recentTxList');
    recEl.innerHTML = s.recentTransactions.length
      ? s.recentTransactions.slice(0, 5).map(renderTxRow).join('')
      : `<div class="empty-box">Belum ada transaksi. Ketuk <strong>Catat Keluar</strong> atau <strong>Catat Masuk</strong> di atas.</div>`;
    bindTxClicks(recEl);

    // Bills tab
    const bs = s.billsSummary;
    document.getElementById('combinedMonthlyTotal').textContent = formatIdr(bs.combinedMonthlyCommitmentIdr);
    document.getElementById('monthlyBillCount').textContent = bs.monthlyCount;
    document.getElementById('monthlyBillSum').textContent = formatIdr(bs.monthlyFixedTotalIdr);
    document.getElementById('yearlyBillCount').textContent = bs.yearlyCount;
    document.getElementById('yearlyBillSum').textContent = `${formatIdr(bs.yearlyFixedTotalIdr)}/thn`;

    const monthly = s.bills.filter((b) => b.cycle === 'monthly');
    const yearly = s.bills.filter((b) => b.cycle === 'yearly');

    const mEl = document.getElementById('monthlyBillsList');
    mEl.innerHTML = monthly.length
      ? monthly.map((b) => renderBillRow(b, false)).join('')
      : `<div class="empty-box">Belum ada biaya bulanan (seperti Kost, Gym, atau langganan AI).</div>`;
    bindBillActions(mEl);

    const yEl = document.getElementById('yearlyBillsList');
    yEl.innerHTML = yearly.length
      ? yearly.map((b) => renderBillRow(b, false)).join('')
      : `<div class="empty-box">Belum ada biaya tahunan (seperti Whoop, domain, atau asuransi).</div>`;
    bindBillActions(yEl);

    // History tab
    document.getElementById('breakdownMonthTag').textContent = formatMonthLabel(s.month);
    const bdEl = document.getElementById('categoryBreakdown');
    if (!s.categoryBreakdown.length) {
      bdEl.innerHTML = `<div class="empty-box">Belum ada pengeluaran di bulan ini.</div>`;
    } else {
      const total = s.categoryBreakdown.reduce((acc, c) => acc + c.total_idr, 0) || 1;
      const palette = ['#38BDF8', '#FB7185', '#A78BFA', '#FBBF24', '#34D399', '#60A5FA'];
      bdEl.innerHTML = s.categoryBreakdown
        .slice(0, 6)
        .map((c, idx) => {
          const pct = Math.max(4, Math.round((c.total_idr / total) * 100));
          return `
            <div class="bd-item">
              <div class="bd-top">
                <span class="bd-name">${esc(CATEGORY_LABELS[c.category] || c.category)}</span>
                <span class="bd-val">${formatIdr(c.total_idr)} (${Math.round((c.total_idr / total) * 100)}%)</span>
              </div>
              <div class="bd-track"><div class="bd-bar" style="width:${pct}%;background:${palette[idx % palette.length]}"></div></div>
            </div>
          `;
        })
        .join('');
    }

    const items = store.getTransactions({ month: ui.month, type: ui.filterType, account: ui.filterAccount });
    const hEl = document.getElementById('historyList');
    if (!items.length) {
      hEl.innerHTML = `<div class="empty-box">Belum ada transaksi sesuai filter ini.</div>`;
    } else {
      const groups = new Map();
      for (const tx of items) {
        if (!groups.has(tx.tx_date)) groups.set(tx.tx_date, []);
        groups.get(tx.tx_date).push(tx);
      }
      let html = '';
      for (const [dateKey, list] of groups.entries()) {
        html += `<div><div class="date-group-title">${esc(formatDateHeading(dateKey, s.today))}</div><div class="stack-list">${list
          .map(renderTxRow)
          .join('')}</div></div>`;
      }
      hEl.innerHTML = html;
      bindTxClicks(hEl);
    }
  }

  /* ---- MODALS ---- */

  function syncTxModalMode() {
    const mode = ui.txForm.type;
    document.querySelectorAll('#txTypeToggle .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === mode));

    const titles = { expense: 'Catat Pengeluaran', income: 'Catat Pemasukan', transfer: 'Transfer Antar Kantong' };
    const btns = { expense: 'Simpan Pengeluaran', income: 'Simpan Pemasukan', transfer: 'Simpan Transfer' };
    document.getElementById('txModalTitle').textContent = titles[mode];
    const sub = document.getElementById('txSubmitBtn');
    sub.textContent = btns[mode];
    sub.classList.remove('income-mode', 'expense-mode');
    if (mode === 'income') sub.classList.add('income-mode');
    if (mode === 'expense') sub.classList.add('expense-mode');

    document.getElementById('txAccountLabel').textContent = mode === 'transfer' ? 'Dari Kantong' : 'Kantong';
    document.getElementById('txToAccountWrap').classList.toggle('hidden', mode !== 'transfer');
    document.getElementById('txCategoryWrap').classList.toggle('hidden', mode === 'transfer');

    if (mode === 'transfer' && ui.txForm.toAccount === ui.txForm.account) {
      ui.txForm.toAccount = ui.txForm.account === 'personal' ? 'warung' : 'personal';
    }

    const cats = mode === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    if (!cats.some((c) => c.id === ui.txForm.category)) ui.txForm.category = cats[0].id;

    const accs = getAccountItems();
    renderPills('txAccountPills', accs, ui.txForm.account, (v) => (ui.txForm.account = v));
    renderPills('txToAccountPills', accs, ui.txForm.toAccount, (v) => (ui.txForm.toAccount = v));
    renderPills('txCategoryPills', cats, ui.txForm.category, (v) => (ui.txForm.category = v));

    document.getElementById('txNoteInput').placeholder =
      mode === 'income'
        ? 'Contoh: Gaji, Omzet warung, Proyek'
        : mode === 'transfer'
        ? 'Contoh: Tarik profit warung ke personal'
        : 'Contoh: Kopi, Makan siang, Kulakan';
  }

  function updateTxFxPreview() {
    const cur = ui.txForm.currency;
    document.getElementById('txQuickChips').classList.toggle('hidden', cur !== 'IDR');
    const fxEl = document.getElementById('txFxPreview');
    if (cur === 'IDR') return fxEl.classList.add('hidden');
    const amt = parseNumeric(document.getElementById('txAmountInput').value, true);
    const rate = store.meta.fx[cur] || 1;
    fxEl.textContent =
      amt > 0
        ? `Estimasi kurs: ~${formatIdr(amt * rate)} (1 ${cur} = ${formatIdr(rate)})`
        : `Kurs estimasi: 1 ${cur} = ${formatIdr(rate)}`;
    fxEl.classList.remove('hidden');
  }

  function openTxModal(mode = 'expense') {
    ui.txForm.type = mode;
    ui.txForm.currency = 'IDR';
    ui.txForm.account = 'personal';
    ui.txForm.toAccount = 'warung';
    document.getElementById('txAmountInput').value = '';
    document.getElementById('txNoteInput').value = '';
    document.getElementById('txDateInput').value = (ui.summary && ui.summary.today) || '';
    document.querySelectorAll('#txCurrencyToggle .cur-btn').forEach((b) => b.classList.toggle('active', b.dataset.cur === 'IDR'));
    syncTxModalMode();
    updateTxFxPreview();
    openModal('txModal');
    setTimeout(() => document.getElementById('txAmountInput').focus(), 100);
  }

  function updateBillHint() {
    const cur = document.getElementById('billCurrencySelect').value;
    const amt = parseNumeric(document.getElementById('billAmountInput').value, cur !== 'IDR');
    const rate = store.meta.fx[cur] || 1;
    const hint = document.getElementById('billEstimateHint');
    if (amt <= 0) return hint.classList.add('hidden');
    const idr = Math.round(amt * rate);
    if (ui.billForm.cycle === 'yearly') {
      const perM = Math.round(idr / 12);
      hint.textContent =
        cur !== 'IDR' ? `Estimasi: ~${formatIdr(idr)}/tahun (~${formatIdr(perM)}/bulan)` : `Setara ~${formatIdr(perM)}/bulan`;
      hint.classList.remove('hidden');
    } else if (cur !== 'IDR') {
      hint.textContent = `Estimasi: ~${formatIdr(idr)}/bulan (1 ${cur} = ${formatIdr(rate)})`;
      hint.classList.remove('hidden');
    } else {
      hint.classList.add('hidden');
    }
  }

  function syncBillCycleUI() {
    const c = ui.billForm.cycle;
    document.querySelectorAll('#billCycleToggle .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === c));
    document.getElementById('billMonthWrap').classList.toggle('hidden', c !== 'yearly');
    updateBillHint();
  }

  function openBillModal(editId = null) {
    const bill = editId ? store.bills.find((b) => b.id === editId) : null;
    document.getElementById('billEditId').value = bill ? String(bill.id) : '';
    document.getElementById('billModalTitle').textContent = bill ? 'Ubah Biaya Rutin' : 'Tambah Biaya Rutin';
    document.getElementById('btnDeleteBill').classList.toggle('hidden', !bill);

    ui.billForm.cycle = bill ? bill.cycle : 'monthly';
    ui.billForm.account = bill ? bill.account_code : 'personal';
    ui.billForm.category = bill ? bill.category : 'langganan';

    document.getElementById('billNameInput').value = bill ? bill.name : '';
    document.getElementById('billCurrencySelect').value = bill ? bill.currency_orig : 'IDR';
    document.getElementById('billAmountInput').value = bill
      ? bill.currency_orig === 'IDR'
        ? Math.round(bill.amount_orig).toLocaleString('id-ID')
        : String(bill.amount_orig)
      : '';
    document.getElementById('billDayInput').value = bill ? bill.day_of_month : 1;
    document.getElementById('billMonthSelect').value = bill && bill.month_of_year ? bill.month_of_year : 1;

    renderPills('billAccountPills', getAccountItems(), ui.billForm.account, (v) => (ui.billForm.account = v));
    renderPills('billCategoryPills', BILL_CATEGORIES, ui.billForm.category, (v) => (ui.billForm.category = v));
    syncBillCycleUI();
    openModal('billModal');
  }

  function openPayBillModal(billId) {
    const bill = store.getBills().find((b) => b.id === billId);
    if (!bill) return;
    document.getElementById('payBillId').value = String(bill.id);
    document.getElementById('payBillName').textContent = bill.name;
    document.getElementById('payBillOrig').textContent = `${formatOrig(bill.amount_orig, bill.currency_orig)} · ${
      bill.cycle === 'yearly' ? 'Tahunan' : 'Bulanan'
    }`;
    document.getElementById('payBillIdrInput').value = Math.round(bill.estimated_idr).toLocaleString('id-ID');
    document.getElementById('payBillDateInput').value = (ui.summary && ui.summary.today) || '';

    ui.payBillAccount = bill.account_code;
    renderPills('payBillAccountPills', getAccountItems(), ui.payBillAccount, (v) => (ui.payBillAccount = v));
    openModal('payBillModal');
  }

  function updateAdjustPreview() {
    const acc = store.accounts.find((a) => a.code === ui.adjustAccount);
    const cur = acc ? Number(acc.balance_idr) : 0;
    document.getElementById('adjustCurrentVal').textContent = formatIdr(cur);
    const raw = document.getElementById('adjustActualInput').value.trim();
    const diffBox = document.getElementById('adjustDiffBox');
    if (!raw) return diffBox.classList.add('hidden');
    const diff = parseNumeric(raw, false) - cur;
    diffBox.textContent = diff === 0 ? 'Saldo sudah sama persis.' : `Selisih penyesuaian: ${formatIdr(diff, true)}`;
    diffBox.classList.remove('hidden');
  }

  function openAdjustModal(accountCode = 'personal') {
    ui.adjustAccount = accountCode;
    const acc = store.accounts.find((a) => a.code === accountCode);
    document.getElementById('adjustActualInput').value =
      acc && acc.balance_idr ? Math.round(acc.balance_idr).toLocaleString('id-ID') : '';
    renderPills('adjustAccountPills', getAccountItems(), ui.adjustAccount, (v) => {
      ui.adjustAccount = v;
      const picked = store.accounts.find((a) => a.code === v);
      document.getElementById('adjustActualInput').value =
        picked && picked.balance_idr ? Math.round(picked.balance_idr).toLocaleString('id-ID') : '';
      updateAdjustPreview();
    });
    updateAdjustPreview();
    openModal('adjustModal');
  }

  function openTxDetailModal(txId) {
    const tx = store.transactions.find((t) => t.id === txId);
    if (!tx) return;
    ui.selectedTxId = tx.id;
    const typeLabel = {
      expense: 'Pengeluaran',
      income: 'Pemasukan',
      transfer_out: 'Transfer Keluar',
      transfer_in: 'Transfer Masuk',
      adjust: 'Penyesuaian Saldo',
    }[tx.type] || tx.type;
    const rows = [
      ['Tipe', typeLabel],
      ['Nominal', formatIdr(Math.abs(tx.amount_idr))],
      ...(tx.currency_orig !== 'IDR' ? [['Mata Uang Asal', formatOrig(tx.amount_orig, tx.currency_orig)]] : []),
      ['Kantong', ACCOUNT_LABELS[tx.account_code] || tx.account_code],
      ['Kategori', CATEGORY_LABELS[tx.category] || tx.category],
      ['Catatan', tx.note || '-'],
      ['Tanggal', tx.tx_date],
    ];
    document.getElementById('txDetailBody').innerHTML = rows
      .map(([k, v]) => `<div class="detail-row"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`)
      .join('');
    openModal('txDetailModal');
  }

  function openSettingsModal() {
    document.getElementById('fxUsdInput').value = Math.round(store.meta.fx.USD || 16500).toLocaleString('id-ID');
    document.getElementById('fxSgdInput').value = Math.round(store.meta.fx.SGD || 12300).toLocaleString('id-ID');
    document.getElementById('importBox').classList.add('hidden');
    document.getElementById('importTextarea').value = '';
    openModal('settingsModal');
  }

  /* ---- BINDINGS ---- */

  function switchTab(tab) {
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    document.getElementById(`tab-${tab}`).classList.add('active');
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    haptic('light');
  }

  document.querySelectorAll('.tab-btn').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  document.querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.jump)));
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closeModal(b.dataset.close)));
  document.querySelectorAll('.sheet-backdrop').forEach((bd) =>
    bd.addEventListener('click', (e) => { if (e.target === bd) bd.classList.add('hidden'); })
  );

  document.getElementById('btnPrevMonth').addEventListener('click', () => {
    if (!ui.month) return;
    ui.month = shiftMonth(ui.month, -1);
    renderAll();
  });
  document.getElementById('btnNextMonth').addEventListener('click', () => {
    if (!ui.month) return;
    ui.month = shiftMonth(ui.month, 1);
    renderAll();
  });

  document.getElementById('btnQuickExpense').addEventListener('click', () => openTxModal('expense'));
  document.getElementById('btnQuickIncome').addEventListener('click', () => openTxModal('income'));
  document.getElementById('btnQuickTransfer').addEventListener('click', () => openTxModal('transfer'));
  document.getElementById('btnOpenAdjust').addEventListener('click', () => openAdjustModal('personal'));
  document.getElementById('btnOpenSettings').addEventListener('click', openSettingsModal);
  document.getElementById('btnAddBill').addEventListener('click', () => openBillModal(null));

  document.querySelectorAll('#txTypeToggle .seg-btn').forEach((b) =>
    b.addEventListener('click', () => { ui.txForm.type = b.dataset.val; syncTxModalMode(); })
  );
  document.querySelectorAll('#txCurrencyToggle .cur-btn').forEach((b) =>
    b.addEventListener('click', () => {
      ui.txForm.currency = b.dataset.cur;
      document.querySelectorAll('#txCurrencyToggle .cur-btn').forEach((x) => x.classList.toggle('active', x.dataset.cur === ui.txForm.currency));
      document.getElementById('txAmountInput').value = '';
      updateTxFxPreview();
    })
  );
  document.getElementById('txAmountInput').addEventListener('input', (e) => {
    if (ui.txForm.currency === 'IDR') formatIntegerInput(e.target);
    updateTxFxPreview();
  });
  document.querySelectorAll('#txQuickChips button').forEach((btn) =>
    btn.addEventListener('click', () => {
      const inp = document.getElementById('txAmountInput');
      inp.value = (parseNumeric(inp.value, false) + Number(btn.dataset.add)).toLocaleString('id-ID');
      haptic('light');
    })
  );

  document.getElementById('txForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cur = ui.txForm.currency;
    const amount = parseNumeric(document.getElementById('txAmountInput').value, cur !== 'IDR');
    if (amount <= 0) return showToast('Masukkan nominal lebih dari 0');
    try {
      await store.addTransaction({
        type: ui.txForm.type,
        amount_orig: amount,
        currency_orig: cur,
        account_code: ui.txForm.account,
        to_account_code: ui.txForm.type === 'transfer' ? ui.txForm.toAccount : undefined,
        category: ui.txForm.category,
        note: document.getElementById('txNoteInput').value.trim(),
        tx_date: document.getElementById('txDateInput').value,
      });
      closeModal('txModal');
      haptic('success');
      renderAll();
      showToast('Tersimpan di Cloud Telegram');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.querySelectorAll('#billCycleToggle .seg-btn').forEach((b) =>
    b.addEventListener('click', () => { ui.billForm.cycle = b.dataset.val; syncBillCycleUI(); })
  );
  document.getElementById('billCurrencySelect').addEventListener('change', () => {
    if (document.getElementById('billCurrencySelect').value === 'IDR') {
      formatIntegerInput(document.getElementById('billAmountInput'));
    }
    updateBillHint();
  });
  document.getElementById('billAmountInput').addEventListener('input', (e) => {
    if (document.getElementById('billCurrencySelect').value === 'IDR') formatIntegerInput(e.target);
    updateBillHint();
  });

  document.getElementById('billForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = document.getElementById('billEditId').value;
    const cur = document.getElementById('billCurrencySelect').value;
    const amount = parseNumeric(document.getElementById('billAmountInput').value, cur !== 'IDR');
    if (amount <= 0) return showToast('Masukkan nominal lebih dari 0');

    const payload = {
      name: document.getElementById('billNameInput').value.trim(),
      amount_orig: amount,
      currency_orig: cur,
      cycle: ui.billForm.cycle,
      day_of_month: Number(document.getElementById('billDayInput').value) || 1,
      month_of_year: ui.billForm.cycle === 'yearly' ? Number(document.getElementById('billMonthSelect').value) || 1 : null,
      account_code: ui.billForm.account,
      category: ui.billForm.category,
    };

    try {
      if (editId) {
        await store.updateBill(Number(editId), payload);
        showToast('Biaya rutin diperbarui');
      } else {
        await store.addBill(payload);
        showToast('Biaya rutin ditambahkan');
      }
      closeModal('billModal');
      haptic('success');
      renderAll();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btnDeleteBill').addEventListener('click', async () => {
    const editId = document.getElementById('billEditId').value;
    if (!editId) return;
    await store.deleteBill(Number(editId));
    closeModal('billModal');
    renderAll();
    showToast('Biaya rutin dihapus');
  });

  document.getElementById('payBillIdrInput').addEventListener('input', (e) => formatIntegerInput(e.target));
  document.getElementById('payBillForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const billId = Number(document.getElementById('payBillId').value);
    const amountIdr = parseNumeric(document.getElementById('payBillIdrInput').value, false);
    if (amountIdr <= 0) return showToast('Masukkan nominal Rupiah');
    try {
      await store.payBill(billId, {
        amount_idr: amountIdr,
        account_code: ui.payBillAccount,
        tx_date: document.getElementById('payBillDateInput').value,
      });
      closeModal('payBillModal');
      haptic('success');
      renderAll();
      showToast('Pembayaran tercatat');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('adjustActualInput').addEventListener('input', (e) => {
    formatIntegerInput(e.target);
    updateAdjustPreview();
  });
  document.getElementById('adjustForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const actual = parseNumeric(document.getElementById('adjustActualInput').value, false);
    await store.adjustBalance({ account_code: ui.adjustAccount, actual_balance_idr: actual });
    closeModal('adjustModal');
    haptic('success');
    renderAll();
    showToast('Saldo disesuaikan');
  });

  document.getElementById('btnConfirmDeleteTx').addEventListener('click', async () => {
    if (!ui.selectedTxId) return;
    await store.deleteTransaction(ui.selectedTxId);
    closeModal('txDetailModal');
    haptic('success');
    renderAll();
    showToast('Transaksi dihapus & saldo dikembalikan');
  });

  document.getElementById('fxUsdInput').addEventListener('input', (e) => formatIntegerInput(e.target));
  document.getElementById('fxSgdInput').addEventListener('input', (e) => formatIntegerInput(e.target));
  document.getElementById('fxForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await store.updateFxRates({
      USD: parseNumeric(document.getElementById('fxUsdInput').value, false),
      SGD: parseNumeric(document.getElementById('fxSgdInput').value, false),
    });
    closeModal('settingsModal');
    renderAll();
    showToast('Kurs diperbarui');
  });

  document.getElementById('btnExportBackup').addEventListener('click', async () => {
    const json = store.exportJson();
    try {
      await navigator.clipboard.writeText(json);
      showToast('Backup JSON disalin ke clipboard');
    } catch {
      document.getElementById('importBox').classList.remove('hidden');
      document.getElementById('importTextarea').value = json;
      showToast('Salin teks backup di kotak bawah');
    }
  });

  document.getElementById('btnToggleImport').addEventListener('click', () => {
    document.getElementById('importBox').classList.toggle('hidden');
  });

  document.getElementById('btnConfirmImport').addEventListener('click', async () => {
    try {
      await store.importJson(document.getElementById('importTextarea').value);
      closeModal('settingsModal');
      renderAll();
      showToast('Backup berhasil dipulihkan');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.querySelectorAll('#typeFilters .chip').forEach((chip) =>
    chip.addEventListener('click', () => {
      ui.filterType = chip.dataset.type;
      document.querySelectorAll('#typeFilters .chip').forEach((c) => c.classList.toggle('active', c === chip));
      renderAll();
    })
  );
  document.querySelectorAll('#accountFilters .chip').forEach((chip) =>
    chip.addEventListener('click', () => {
      ui.filterAccount = chip.dataset.account;
      document.querySelectorAll('#accountFilters .chip').forEach((c) => c.classList.toggle('active', c === chip));
      renderAll();
    })
  );

  // Boot
  store
    .load()
    .then(() => renderAll())
    .catch((err) => showToast(err.message || 'Gagal memuat data'));
})();
