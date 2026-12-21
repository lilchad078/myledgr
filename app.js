(function () {
  'use strict';

  const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  if (tg) {
    tg.ready();
    tg.expand();
    if (tg.setHeaderColor) tg.setHeaderColor('#09090B');
    if (tg.setBackgroundColor) tg.setBackgroundColor('#09090B');
  }

  const store = new window.LedgerStore();
  const normalizeCat =
    window.LedgerNormalizeCategory ||
    ((cat) => String(cat || 'lifestyle').toLowerCase());

  const MONTH_SHORT = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];

  // Unified 6 expense categories used across Spend, Recurring, and Activity breakdown
  const EXPENSE_CATEGORIES = [
    { id: 'food', label: 'Food & Drink' },
    { id: 'living', label: 'Living' },
    { id: 'wellness', label: 'Wellness' },
    { id: 'subscriptions', label: 'Subscriptions' },
    { id: 'business', label: 'Business' },
    { id: 'lifestyle', label: 'Lifestyle' },
  ];

  // 4 Add balance sources tailored for freelance/business (no Salary)
  const INCOME_CATEGORIES = [
    { id: 'freelance', label: 'Freelance' },
    { id: 'revenue', label: 'Business' },
    { id: 'returns', label: 'Trading / Bot' },
    { id: 'other_income', label: 'Other' },
  ];

  const BILL_CATEGORIES = EXPENSE_CATEGORIES;

  // Covers current canonical IDs + legacy IDs so historical CloudStorage entries render cleanly
  const CATEGORY_LABELS = {
    food: 'Food & Drink',
    dining: 'Food & Drink',
    makan: 'Food & Drink',
    living: 'Living',
    kost: 'Living',
    wellness: 'Wellness',
    gym: 'Wellness',
    subscriptions: 'Subscriptions',
    langganan: 'Subscriptions',
    software: 'Subscriptions',
    ops: 'Subscriptions',
    business: 'Business',
    warung: 'Business',
    lifestyle: 'Lifestyle',
    mobility: 'Lifestyle',
    transport: 'Lifestyle',
    other: 'Lifestyle',
    lainnya: 'Lifestyle',
    freelance: 'Freelance',
    proyek: 'Freelance',
    revenue: 'Business',
    omzet_warung: 'Business',
    returns: 'Trading / Bot',
    trading: 'Trading / Bot',
    bot: 'Trading / Bot',
    other_income: 'Other',
    pemasukan: 'Other',
    salary: 'Other',
    gaji: 'Other',
    transfer: 'Move',
    reconciliation: 'Reconciliation',
    penyesuaian: 'Reconciliation',
  };

  const BREAKDOWN_PALETTE = [
    '#F4F4F6',
    '#D4A373',
    '#6EE7B7',
    '#94A3B8',
    '#A1A1AA',
    '#FCA5A5',
  ];

  const CURRENCY_PREFIX = { IDR: 'Rp', USD: '$', SGD: 'S$' };

  const ui = {
    month: '',
    summary: null,
    filterType: 'all',
    filterAccount: 'all',
    filterCategory: null,
    txForm: {
      editId: null,
      type: 'expense',
      currency: 'IDR',
      account: 'personal',
      toAccount: 'warung',
      category: 'food',
      manualCat: false,
      lockedType: false,
      allowMove: true,
    },
    billForm: {
      cycle: 'monthly',
      account: 'personal',
      category: 'subscriptions',
      manualCat: false,
    },
    payBillAccount: 'personal',
    adjustAccount: 'personal',
    selectedTxId: null,
  };

  const AUTO_EXPENSE_RULES = [
    ['wellness', /\b(whoop|gym|fitness|pilates|yoga|padel|tennis|run|vitamin|supplement|doctor|clinic|dentist|barber|haircut|skincare|massage|spa|sehat|obat)\b/i],
    ['living', /\b(kost|kos|rent|sewa|apt|apartment|studio|listrik|pln|water|wifi|internet|indihome|biznet|laundry|room|house)\b/i],
    ['subscriptions', /\b(vps|server|domain|cloudflare|vercel|aws|digitalocean|hetzner|vultr|github|api|proxy|rpc|node|infra|hosting|gemini|claude|chatgpt|openai|cursor|spotify|netflix|youtube|icloud|apple|google|adobe|figma|notion|canva|telegram|prime|disney|sub|subs|subscription)\b/i],
    ['food', /\b(kopi|coffee|matcha|latte|cafe|makan|lunch|dinner|breakfast|food|gofood|grabfood|snack|boba|tea|sushi|ramen|burger|pizza|bakso|nasi|ayam|sarapan|jajan|minum|eat|meal)\b/i],
    ['business', /\b(stok|stock|kulakan|supplier|inventory|restock|packaging|toko|store|shop|ads|marketing|warung|modal)\b/i],
    ['lifestyle', /\b(grab|gojek|uber|taxi|bensin|fuel|pertamina|shell|parkir|parking|tol|toll|flight|tiket|ticket|train|kereta|motor|car|baju|shoes|sepatu|uniqlo|zara|belanja|tokopedia|shopee|cinema|bioskop|concert|bar|hangout|gift|kado|transport)\b/i],
  ];

  const AUTO_INCOME_RULES = [
    ['freelance', /\b(client|project|proyek|freelance|invoice|fee|design|dev|web|work|jasa|dp|pelunasan)\b/i],
    ['revenue', /\b(omzet|sales|revenue|business|bisnis|store|payout|setoran|toko|jualan)\b/i],
    ['returns', /\b(bot|trade|trading|profit|yield|crypto|sol|btc|eth|usdt|pnl|dividen|airdrop|staking)\b/i],
  ];

  function inferCategory(text, mode) {
    const clean = String(text || '').trim();
    if (!clean) return null;
    const rules = mode === 'income' ? AUTO_INCOME_RULES : AUTO_EXPENSE_RULES;
    for (const [catId, regex] of rules) {
      if (regex.test(clean)) return catId;
    }
    return null;
  }

  function addMonthsIso(isoDate, deltaMonths) {
    const [y, m, d] = isoDate.split('-').map(Number);
    const nextMonthDate = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
    const ny = nextMonthDate.getUTCFullYear();
    const nm = nextMonthDate.getUTCMonth() + 1;
    const maxDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
    return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, maxDay)).padStart(2, '0')}`;
  }

  function formatShortDate(isoDate) {
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '-';
    const [y, m, d] = isoDate.split('-').map(Number);
    return `${MONTH_SHORT[m - 1]} ${d}, ${y}`;
  }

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
    const sign = withSign ? (num > 0 ? '+' : num < 0 ? '−' : '') : num < 0 ? '−' : '';
    return `${sign}Rp ${Math.abs(num).toLocaleString('id-ID')}`;
  }

  function formatHeroIdr(val) {
    const num = Math.round(Number(val) || 0);
    const sign = num < 0 ? '−' : '';
    return `${sign}<span class="cur">Rp</span>${Math.abs(num).toLocaleString('id-ID')}`;
  }

  function formatOrig(amount, currency) {
    if (currency === 'IDR') return formatIdr(amount);
    const num = Number(amount);
    const formatted = Number.isInteger(num) ? num.toLocaleString('en-US') : num.toFixed(2);
    return `${currency} ${formatted}`;
  }

  function formatMonthLabel(ym) {
    if (!ym) return '-';
    const [y, m] = ym.split('-').map(Number);
    return `${MONTH_SHORT[m - 1]} ${y}`;
  }

  function shiftMonth(ym, delta) {
    const [y, m] = ym.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  function shiftIsoDay(isoDate, delta) {
    const [y, m, d] = isoDate.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + delta));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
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

  function ordinal(day) {
    const n = Number(day) || 1;
    const mod100 = n % 100;
    if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
    const suffix = { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th';
    return `${n}${suffix}`;
  }

  function formatDateHeading(isoDate, todayIso) {
    if (isoDate === todayIso) return 'Today';
    if (todayIso && isoDate === shiftIsoDay(todayIso, -1)) return 'Yesterday';
    const [y, m, d] = isoDate.split('-').map(Number);
    return `${d} ${MONTH_SHORT[m - 1]} ${y}`;
  }

  function getAccountName(code) {
    const acc = store.accounts.find((a) => a.code === code);
    return acc ? acc.name : code;
  }

  function getCategoryLabel(category, txType = 'expense') {
    const canon = normalizeCat(category, txType);
    return CATEGORY_LABELS[canon] || CATEGORY_LABELS[category] || category || 'Lifestyle';
  }

  function getCategoryIcon(category, txType) {
    if (txType === 'income') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M17 7L7 17"/><path d="M7 9v8h8"/></svg>';
    }
    if (txType === 'transfer_in' || txType === 'transfer_out' || category === 'transfer') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9h14l-3.5-3.5"/><path d="M19 15H5l3.5 3.5"/></svg>';
    }
    if (txType === 'adjust' || category === 'reconciliation' || category === 'penyesuaian') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h16"/><circle cx="9" cy="8" r="2"/><path d="M4 16h16"/><circle cx="15" cy="16" r="2"/></svg>';
    }
    const canon = normalizeCat(category, 'expense');
    switch (canon) {
      case 'wellness':
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l2.5-6 4 12 2.5-6H21"/></svg>';
      case 'subscriptions':
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3l3 3-3 3"/><path d="M4 11V9a3 3 0 0 1 3-3h13"/><path d="M7 21l-3-3 3-3"/><path d="M20 13v2a3 3 0 0 1-3 3H4"/></svg>';
      case 'living':
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10.5L12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z"/></svg>';
      case 'food':
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M5 10h11v5a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4v-5z"/><path d="M16 11h2a2 2 0 0 1 0 4h-2"/><path d="M8 6v1.5M12 6v1.5"/></svg>';
      case 'business':
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="12" rx="2"/><path d="M8 8V6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
      case 'lifestyle':
      default:
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8h12l-1 12H7L6 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>';
    }
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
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

  function getDueTag(bill) {
    if (bill.isPaid) return `<span class="status-tag paid">Paid</span>`;
    if (bill.isOverdue) return `<span class="status-tag overdue">${Math.abs(bill.daysUntil)}d overdue</span>`;
    if (bill.daysUntil === 0) return `<span class="status-tag due">Due today</span>`;
    if (bill.daysUntil <= 7) return `<span class="status-tag due">In ${bill.daysUntil}d</span>`;
    if (bill.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(bill.dueDate)) {
      const [, m, d] = bill.dueDate.split('-').map(Number);
      return `<span class="status-tag neutral">${MONTH_SHORT[m - 1]} ${d}</span>`;
    }
    const dueLabel =
      bill.cycle === 'yearly'
        ? `${MONTH_SHORT[(bill.month_of_year || 1) - 1]} ${bill.day_of_month}`
        : `Every ${ordinal(bill.day_of_month)}`;
    return `<span class="status-tag neutral">${dueLabel}</span>`;
  }

  function renderBillRow(bill, compact = false) {
    const accName = getAccountName(bill.account_code);
    const fxNote = bill.currency_orig !== 'IDR' ? formatOrig(bill.amount_orig, bill.currency_orig) : '';
    const extraInfo = fxNote
      ? `${fxNote} · ${accName}`
      : bill.cycle === 'yearly'
      ? `~${formatIdr(bill.monthly_equivalent_idr)}/mo · ${accName}`
      : accName;

    return `
      <div class="ledger-row ${!compact ? 'clickable' : ''}" ${!compact ? `data-edit-bill="${bill.id}"` : ''}>
        <div class="row-icon">${getCategoryIcon(bill.category, 'expense')}</div>
        <div class="bill-body">
          <div class="bill-head">
            <div class="row-title">${esc(bill.name)}</div>
            <div class="tx-amount">${formatIdr(bill.estimated_idr)}</div>
          </div>
          <div class="bill-foot">
            <div class="bill-meta">
              ${getDueTag(bill)}
              <span class="dot-sep">&middot;</span>
              <span class="meta-trunc">${esc(extraInfo)}</span>
            </div>
            ${!bill.isPaid ? `<button type="button" class="btn-pay" data-pay-bill="${bill.id}">Pay</button>` : ''}
          </div>
        </div>
      </div>
    `;
  }

  function bindBillActions(root) {
    root.querySelectorAll('[data-pay-bill]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        openPayBillModal(Number(b.dataset.payBill));
      })
    );
    root.querySelectorAll('[data-edit-bill]').forEach((b) =>
      b.addEventListener('click', () => openBillModal(Number(b.dataset.editBill)))
    );
  }

  function renderTxRow(tx) {
    let sign = '−';
    let cls = 'expense';
    if (tx.type === 'income') { sign = '+'; cls = 'income'; }
    else if (tx.type === 'transfer_in') { sign = '+'; cls = 'transfer'; }
    else if (tx.type === 'transfer_out') { sign = '−'; cls = 'transfer'; }
    else if (tx.type === 'adjust') { sign = tx.amount_idr >= 0 ? '+' : '−'; cls = 'adjust'; }

    const catLabel = getCategoryLabel(tx.category, tx.type);
    const accName = getAccountName(tx.account_code);
    const title = tx.note || catLabel || 'Entry';
    const subMeta =
      catLabel.toLowerCase() === accName.toLowerCase()
        ? `<span>${esc(accName)}</span>`
        : `<span>${esc(catLabel)}</span><span class="dot-sep">&middot;</span><span>${esc(accName)}</span>`;
    const curSub =
      tx.currency_orig && tx.currency_orig !== 'IDR'
        ? `<span class="row-sub-amount">${esc(formatOrig(tx.amount_orig, tx.currency_orig))}</span>`
        : '';

    return `
      <div class="ledger-row clickable" data-tx-id="${tx.id}">
        <div class="row-icon ${tx.type === 'income' ? 'income' : ''}">${getCategoryIcon(tx.category, tx.type)}</div>
        <div class="row-main">
          <div class="row-title">${esc(title)}</div>
          <div class="row-sub">${subMeta}</div>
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

  function syncTypeFilterChips() {
    document.querySelectorAll('#typeFilters .chip').forEach((c) => {
      c.classList.toggle('active', c.dataset.type === ui.filterType);
    });
  }

  function renderAll() {
    const s = store.getSummary(ui.month || undefined);
    ui.summary = s;
    ui.month = s.month;

    // Clear stale category filter if the current month has no entries in that category
    if (ui.filterCategory && !s.categoryBreakdown.some((c) => c.category === ui.filterCategory)) {
      ui.filterCategory = null;
    }

    const syncEl = document.getElementById('syncStatus');
    const syncLabel = document.getElementById('syncLabel');
    const settingsSync = document.getElementById('settingsSyncStatus');
    if (store.mode === 'telegram_cloud') {
      syncLabel.textContent = 'Cloud synced';
      syncEl.classList.add('cloud');
      settingsSync.textContent = 'Telegram Cloud';
    } else {
      syncLabel.textContent = 'Local preview';
      syncEl.classList.remove('cloud');
      settingsSync.textContent = 'Local browser';
    }

    // Overview Hero: Available (Personal + Business + Apple Pay) + subtle Saving line underneath
    const monthLabel = formatMonthLabel(s.month);
    document.getElementById('currentMonthLabel').textContent = monthLabel;
    document.getElementById('totalBalance').innerHTML = formatHeroIdr(s.availableBalanceIdr);
    document.getElementById('savingBalanceVal').textContent = formatIdr(s.savingBalanceIdr);

    const deltaEl = document.getElementById('heroDelta');
    deltaEl.classList.remove('pos', 'neg', 'hidden');
    if (s.monthIncomeIdr > 0 || s.monthExpenseIdr > 0) {
      const net = s.monthNetIdr;
      if (net > 0) {
        deltaEl.textContent = `${formatIdr(net, true)} net in ${monthLabel}`;
        deltaEl.classList.add('pos');
      } else if (net < 0) {
        deltaEl.textContent = `${formatIdr(net, true)} net in ${monthLabel}`;
        deltaEl.classList.add('neg');
      } else {
        deltaEl.textContent = `Break-even in ${monthLabel}`;
      }
    } else {
      deltaEl.classList.add('hidden');
    }

    // Cashflow card (Added / Spent)
    document.getElementById('monthIncome').textContent = formatIdr(s.monthIncomeIdr);
    document.getElementById('monthExpense').textContent = formatIdr(s.monthExpenseIdr);

    const ratioFill = document.getElementById('ratioFill');
    const ratioCaption = document.getElementById('ratioCaption');
    const ratioPct = document.getElementById('ratioPct');
    ratioFill.classList.remove('over');

    if (s.monthIncomeIdr > 0) {
      const rawPct = Math.round((s.monthExpenseIdr / s.monthIncomeIdr) * 100);
      ratioFill.style.width = `${Math.min(100, rawPct)}%`;
      if (s.monthNetIdr >= 0) {
        ratioCaption.textContent = `${formatIdr(s.monthNetIdr)} left this month`;
        ratioPct.textContent = `${rawPct}% spent`;
      } else {
        ratioFill.classList.add('over');
        ratioCaption.textContent = `${formatIdr(Math.abs(s.monthNetIdr))} over added balance`;
        ratioPct.textContent = `${rawPct}%`;
      }
    } else if (s.monthExpenseIdr > 0) {
      ratioFill.style.width = '100%';
      ratioFill.classList.add('over');
      ratioCaption.textContent = 'No balance added this month';
      ratioPct.textContent = '';
    } else {
      ratioFill.style.width = '0%';
      ratioCaption.textContent = `No activity in ${monthLabel}`;
      ratioPct.textContent = '';
    }

    // Accounts 2x2
    const accGrid = document.getElementById('accountsGrid');
    accGrid.innerHTML = s.accounts
      .map(
        (acc) => `
          <button type="button" class="account-card" data-acc="${esc(acc.code)}">
            <div class="acc-top">
              <div class="acc-name-row">
                <span class="acc-pip" style="background:${esc(acc.color)}"></span>
                <span class="acc-name">${esc(acc.name)}</span>
              </div>
              ${acc.subtitle ? `<div class="acc-sub">${esc(acc.subtitle)}</div>` : ''}
            </div>
            <div class="acc-bal">${formatIdr(acc.balance_idr)}</div>
          </button>
        `
      )
      .join('');
    accGrid.querySelectorAll('.account-card').forEach((card) =>
      card.addEventListener('click', () => openAdjustModal(card.dataset.acc))
    );

    // Upcoming Recurring
    const upEl = document.getElementById('upcomingBillsList');
    if (s.upcomingBills.length) {
      upEl.innerHTML = `<div class="ledger-group">${s.upcomingBills
        .slice(0, 4)
        .map((b) => renderBillRow(b, true))
        .join('')}</div>`;
      bindBillActions(upEl);
    } else if (s.bills.length) {
      upEl.innerHTML = `<div class="empty-box">All recurring plans are settled for this cycle.</div>`;
    } else {
      upEl.innerHTML = `<div class="empty-box">No recurring bills yet. Add living, wellness, or subscriptions in <strong>Recurring</strong>.</div>`;
    }

    // Recent Activity
    const recEl = document.getElementById('recentTxList');
    if (s.recentTransactions.length) {
      recEl.innerHTML = `<div class="ledger-group">${s.recentTransactions
        .slice(0, 5)
        .map(renderTxRow)
        .join('')}</div>`;
      bindTxClicks(recEl);
    } else {
      recEl.innerHTML = `<div class="empty-box">No entries yet. Tap <strong>Spend</strong> or <strong>Add balance</strong> to start.</div>`;
    }

    // Recurring tab
    const bs = s.billsSummary;
    document.getElementById('combinedMonthlyTotal').innerHTML = formatHeroIdr(bs.combinedMonthlyCommitmentIdr);
    document.getElementById('monthlyBillCount').textContent = bs.monthlyCount;
    document.getElementById('monthlyBillSum').textContent = formatIdr(bs.monthlyFixedTotalIdr);
    document.getElementById('yearlyBillCount').textContent = bs.yearlyCount;
    document.getElementById('yearlyBillSum').textContent = `${formatIdr(bs.yearlyFixedTotalIdr)}/yr`;

    const monthly = s.bills.filter((b) => b.cycle === 'monthly');
    const yearly = s.bills.filter((b) => b.cycle === 'yearly');

    const mEl = document.getElementById('monthlyBillsList');
    if (monthly.length) {
      mEl.innerHTML = `<div class="ledger-group">${monthly.map((b) => renderBillRow(b, false)).join('')}</div>`;
      bindBillActions(mEl);
    } else {
      mEl.innerHTML = `<div class="empty-box">No monthly items yet (e.g. rent, gym, VPS, AI tools).</div>`;
    }

    const yEl = document.getElementById('yearlyBillsList');
    if (yearly.length) {
      yEl.innerHTML = `<div class="ledger-group">${yearly.map((b) => renderBillRow(b, false)).join('')}</div>`;
      bindBillActions(yEl);
    } else {
      yEl.innerHTML = `<div class="empty-box">No annual plans yet (e.g. Whoop, domains, memberships).</div>`;
    }

    // Activity tab
    document.getElementById('breakdownMonthTag').textContent = ui.filterCategory
      ? `${monthLabel} · Filtered`
      : s.categoryBreakdown.length
      ? `${monthLabel} · Tap to filter`
      : monthLabel;
    document.getElementById('breakdownTotal').textContent = formatIdr(s.monthExpenseIdr);
    document.getElementById('btnClearCatFilter').classList.toggle('hidden', !ui.filterCategory);

    const barEl = document.getElementById('breakdownBar');
    const bdEl = document.getElementById('categoryBreakdown');

    if (!s.categoryBreakdown.length) {
      barEl.classList.add('hidden');
      barEl.innerHTML = '';
      bdEl.innerHTML = `<div class="empty-box" style="border:none;padding:10px 0 4px;">No spending recorded in ${esc(monthLabel)}.</div>`;
    } else {
      const total = s.categoryBreakdown.reduce((acc, c) => acc + c.total_idr, 0) || 1;
      const top = s.categoryBreakdown.slice(0, 6);
      barEl.classList.remove('hidden');
      barEl.innerHTML = top
        .map((c, idx) => {
          const pct = Math.max(3, (c.total_idr / total) * 100);
          const dimmed = ui.filterCategory && ui.filterCategory !== c.category ? ' dimmed' : '';
          return `<div class="stacked-seg${dimmed}" style="width:${pct}%;background:${BREAKDOWN_PALETTE[idx % BREAKDOWN_PALETTE.length]}"></div>`;
        })
        .join('');

      bdEl.innerHTML = top
        .map((c, idx) => {
          const pct = Math.round((c.total_idr / total) * 100);
          const isActive = ui.filterCategory === c.category;
          const isDimmed = Boolean(ui.filterCategory && !isActive);
          return `
            <button type="button" class="bd-row bd-filter-row ${isActive ? 'active' : ''} ${isDimmed ? 'dimmed' : ''}" data-cat="${esc(c.category)}">
              <div class="bd-left">
                <span class="bd-dot" style="background:${BREAKDOWN_PALETTE[idx % BREAKDOWN_PALETTE.length]}"></span>
                <span class="bd-name">${esc(getCategoryLabel(c.category, 'expense'))}</span>
              </div>
              <div class="bd-right">
                <span class="bd-pct">${pct}%</span>
                <span class="bd-val">${formatIdr(c.total_idr)}</span>
              </div>
            </button>
          `;
        })
        .join('');

      bdEl.querySelectorAll('[data-cat]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const picked = btn.dataset.cat;
          if (ui.filterCategory === picked) {
            ui.filterCategory = null;
          } else {
            ui.filterCategory = picked;
            if (ui.filterType === 'income' || ui.filterType === 'transfer') {
              ui.filterType = 'expense';
              syncTypeFilterChips();
            }
          }
          haptic('light');
          renderAll();
        });
      });
    }

    syncTypeFilterChips();
    const items = store.getTransactions({
      month: ui.month,
      type: ui.filterType,
      account: ui.filterAccount,
      category: ui.filterCategory || 'all',
    });
    const hEl = document.getElementById('historyList');
    if (!items.length) {
      hEl.innerHTML = `<div class="empty-box">No transactions match this filter.</div>`;
    } else {
      const groups = new Map();
      for (const tx of items) {
        if (!groups.has(tx.tx_date)) groups.set(tx.tx_date, []);
        groups.get(tx.tx_date).push(tx);
      }
      let html = '';
      for (const [dateKey, list] of groups.entries()) {
        html += `<div><div class="date-group-title">${esc(formatDateHeading(dateKey, s.today))}</div><div class="ledger-group">${list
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
    const isEdit = Boolean(ui.txForm.editId);

    const toggleWrap = document.getElementById('txTypeToggle');
    toggleWrap.classList.toggle('hidden', ui.txForm.lockedType);
    toggleWrap.querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.val === mode);
      if (b.dataset.val === 'transfer') {
        b.classList.toggle('hidden', !ui.txForm.allowMove);
      }
    });

    const addTitles = { expense: 'Record expense', income: 'Add balance', transfer: 'Move funds' };
    const editTitles = { expense: 'Edit expense', income: 'Edit balance entry', transfer: 'Edit move' };
    const addBtns = { expense: 'Record expense', income: 'Add balance', transfer: 'Move funds' };

    document.getElementById('txModalTitle').textContent = isEdit ? editTitles[mode] : addTitles[mode];
    document.getElementById('txSubmitBtn').textContent = isEdit ? 'Save changes' : addBtns[mode];

    document.getElementById('txTransferAccounts').classList.toggle('hidden', mode !== 'transfer');
    document.getElementById('txAccountWrap').classList.toggle('hidden', mode === 'transfer');
    document.getElementById('txCategoryWrap').classList.toggle('hidden', mode === 'transfer');

    if (mode === 'transfer' && ui.txForm.toAccount === ui.txForm.account) {
      ui.txForm.toAccount = ui.txForm.account === 'personal' ? 'warung' : 'personal';
    }

    const cats = mode === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    if (!cats.some((c) => c.id === ui.txForm.category)) ui.txForm.category = cats[0].id;

    document.getElementById('txCategoryLabel').textContent = mode === 'income' ? 'Source' : 'Category';
    document.getElementById('txNoteLabel').textContent = mode === 'expense' ? 'What for?' : 'Note';

    const catPillsEl = document.getElementById('txCategoryPills');
    catPillsEl.className = mode === 'income' ? 'pill-grid-2' : 'pill-grid-3';

    const accs = getAccountItems();
    renderPills('txAccountPills', accs, ui.txForm.account, (v) => {
      ui.txForm.account = v;
    });
    renderPills('txFromAccountPills', accs, ui.txForm.account, (v) => {
      ui.txForm.account = v;
      if (ui.txForm.toAccount === v) {
        ui.txForm.toAccount = accs.find((a) => a.id !== v).id;
        renderPills('txToAccountPills', accs, ui.txForm.toAccount, (nv) => (ui.txForm.toAccount = nv));
      }
    });
    renderPills('txToAccountPills', accs, ui.txForm.toAccount, (v) => (ui.txForm.toAccount = v));
    renderPills('txCategoryPills', cats, ui.txForm.category, (v) => {
      ui.txForm.category = v;
      ui.txForm.manualCat = true;
    });

    document.getElementById('txNoteInput').placeholder =
      mode === 'income'
        ? 'e.g. Client invoice, Business payout, Trading'
        : mode === 'transfer'
        ? 'e.g. Move to Saving, Top up Apple Pay'
        : 'e.g. Matcha, Gym, VPS, Grab';
  }

  function updateTxFxPreview() {
    const cur = ui.txForm.currency;
    document.getElementById('txCurrencyPrefix').textContent = CURRENCY_PREFIX[cur] || cur;
    document.getElementById('txQuickChips').classList.toggle('hidden', cur !== 'IDR');
    const fxEl = document.getElementById('txFxPreview');
    if (cur === 'IDR') return fxEl.classList.add('hidden');
    const amt = parseNumeric(document.getElementById('txAmountInput').value, true);
    const rate = store.meta.fx[cur] || 1;
    fxEl.textContent =
      amt > 0
        ? `Estimated: ~${formatIdr(amt * rate)} (1 ${cur} = ${formatIdr(rate)})`
        : `Rate: 1 ${cur} = ${formatIdr(rate)}`;
    fxEl.classList.remove('hidden');
  }

  function openTxModal(mode = 'expense') {
    ui.txForm.editId = null;
    ui.txForm.type = mode;
    ui.txForm.currency = 'IDR';
    ui.txForm.account = 'personal';
    ui.txForm.toAccount = 'bot';
    ui.txForm.category = mode === 'income' ? 'freelance' : 'food';
    ui.txForm.manualCat = false;
    ui.txForm.lockedType = false;
    ui.txForm.allowMove = true;

    document.getElementById('txEditId').value = '';
    document.getElementById('txAmountInput').value = '';
    document.getElementById('txNoteInput').value = '';
    document.getElementById('txDateInput').value = (ui.summary && ui.summary.today) || '';
    document.querySelectorAll('#txCurrencyToggle .cur-btn').forEach((b) => b.classList.toggle('active', b.dataset.cur === 'IDR'));
    syncTxModalMode();
    updateTxFxPreview();
    openModal('txModal');
    setTimeout(() => document.getElementById('txAmountInput').focus(), 120);
  }

  function openEditTxModal(txId) {
    const tx = store.transactions.find((t) => t.id === Number(txId));
    if (!tx || tx.type === 'adjust') return;

    const isTransfer = Boolean(tx.transfer_group_id);
    ui.txForm.editId = tx.id;
    ui.txForm.currency = (tx.currency_orig || 'IDR').toUpperCase();
    ui.txForm.manualCat = true;

    if (isTransfer) {
      const pair = store.getTransferPair(tx);
      ui.txForm.type = 'transfer';
      ui.txForm.account = pair && pair.outTx ? pair.outTx.account_code : tx.account_code;
      ui.txForm.toAccount = pair && pair.inTx ? pair.inTx.account_code : 'bot';
      ui.txForm.category = 'transfer';
      ui.txForm.lockedType = true;
      ui.txForm.allowMove = true;
    } else {
      ui.txForm.type = tx.type === 'income' ? 'income' : 'expense';
      ui.txForm.account = tx.account_code;
      ui.txForm.toAccount = tx.account_code === 'personal' ? 'bot' : 'personal';
      ui.txForm.category = normalizeCat(tx.category, ui.txForm.type);
      ui.txForm.lockedType = Boolean(tx.bill_id);
      ui.txForm.allowMove = false;
    }

    document.getElementById('txEditId').value = String(tx.id);
    document.getElementById('txAmountInput').value =
      ui.txForm.currency === 'IDR'
        ? Math.round(Number(tx.amount_orig)).toLocaleString('id-ID')
        : String(tx.amount_orig);
    document.getElementById('txNoteInput').value = tx.note || '';
    document.getElementById('txDateInput').value = tx.tx_date || (ui.summary && ui.summary.today) || '';
    document.querySelectorAll('#txCurrencyToggle .cur-btn').forEach((b) =>
      b.classList.toggle('active', b.dataset.cur === ui.txForm.currency)
    );

    closeModal('txDetailModal');
    syncTxModalMode();
    updateTxFxPreview();
    openModal('txModal');
  }

  function updateBillDateHint() {
    const raw = document.getElementById('billDateInput').value;
    const hint = document.getElementById('billDateHint');
    const today = (ui.summary && ui.summary.today) || '';
    if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      hint.textContent = 'Pick the next due date (or when you last paid and we roll it forward).';
      return;
    }
    const day = Number(raw.slice(8, 10));
    const month = Number(raw.slice(5, 7));
    if (today && raw < today) {
      let nextIso = raw;
      while (nextIso < today) {
        nextIso = addMonthsIso(nextIso, ui.billForm.cycle === 'yearly' ? 12 : 1);
      }
      hint.textContent = `${formatShortDate(raw)} already passed · scheduled next for ${formatShortDate(nextIso)}.`;
    } else if (ui.billForm.cycle === 'yearly') {
      hint.textContent = `Renews every year on ${MONTH_SHORT[month - 1]} ${day}.`;
    } else {
      hint.textContent = `Repeats every month on the ${ordinal(day)}.`;
    }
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
        cur !== 'IDR' ? `Est. ~${formatIdr(idr)}/yr (~${formatIdr(perM)}/mo)` : `Amortized ~${formatIdr(perM)}/mo`;
      hint.classList.remove('hidden');
    } else if (cur !== 'IDR') {
      hint.textContent = `Est. ~${formatIdr(idr)}/mo (1 ${cur} = ${formatIdr(rate)})`;
      hint.classList.remove('hidden');
    } else {
      hint.classList.add('hidden');
    }
  }

  function syncBillCycleUI() {
    const c = ui.billForm.cycle;
    document.querySelectorAll('#billCycleToggle .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.val === c));
    updateBillHint();
    updateBillDateHint();
  }

  function openBillModal(editId = null) {
    const bill = editId ? store.getBills().find((b) => b.id === editId) : null;
    document.getElementById('billEditId').value = bill ? String(bill.id) : '';
    document.getElementById('billModalTitle').textContent = bill ? 'Edit recurring' : 'Add recurring';
    document.getElementById('btnDeleteBill').classList.toggle('hidden', !bill);

    ui.billForm.cycle = bill ? bill.cycle : 'monthly';
    ui.billForm.account = bill ? bill.account_code : 'personal';
    ui.billForm.category = bill ? normalizeCat(bill.category, 'expense') : 'subscriptions';
    ui.billForm.manualCat = Boolean(bill);

    const today = (ui.summary && ui.summary.today) || new Date().toISOString().slice(0, 10);
    const defaultNextDate = bill ? bill.dueDate : addMonthsIso(today, 1);

    document.getElementById('billNameInput').value = bill ? bill.name : '';
    document.getElementById('billCurrencySelect').value = bill ? bill.currency_orig : 'IDR';
    document.getElementById('billAmountInput').value = bill
      ? bill.currency_orig === 'IDR'
        ? Math.round(bill.amount_orig).toLocaleString('id-ID')
        : String(bill.amount_orig)
      : '';
    document.getElementById('billDateInput').value = defaultNextDate;

    renderPills('billAccountPills', getAccountItems(), ui.billForm.account, (v) => {
      ui.billForm.account = v;
    });
    renderPills('billCategoryPills', BILL_CATEGORIES, ui.billForm.category, (v) => {
      ui.billForm.category = v;
      ui.billForm.manualCat = true;
    });
    syncBillCycleUI();
    openModal('billModal');
  }

  function openPayBillModal(billId) {
    const bill = store.getBills().find((b) => b.id === billId);
    if (!bill) return;
    document.getElementById('payBillId').value = String(bill.id);
    document.getElementById('payBillName').textContent = bill.name;
    document.getElementById('payBillOrig').textContent = `${formatOrig(bill.amount_orig, bill.currency_orig)} · ${
      bill.cycle === 'yearly' ? 'Annual' : 'Monthly'
    }`;
    document.getElementById('payBillIdrInput').value = Math.round(bill.estimated_idr).toLocaleString('id-ID');
    document.getElementById('payBillDateInput').value = (ui.summary && ui.summary.today) || '';

    ui.payBillAccount = bill.account_code;
    renderPills('payBillAccountPills', getAccountItems(), ui.payBillAccount, (v) => {
      ui.payBillAccount = v;
    });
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
    diffBox.textContent = diff === 0 ? 'Matches recorded balance.' : `Adjustment variance: ${formatIdr(diff, true)}`;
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
      expense: 'Spend',
      income: 'Add balance',
      transfer_out: 'Move out',
      transfer_in: 'Move in',
      adjust: 'Reconciliation',
    }[tx.type] || tx.type;

    const sign = tx.type === 'income' || tx.type === 'transfer_in' || (tx.type === 'adjust' && tx.amount_idr >= 0) ? '+' : '−';
    const amtEl = document.getElementById('txDetailAmount');
    amtEl.textContent = `${sign}${formatIdr(Math.abs(tx.amount_idr))}`;
    amtEl.classList.toggle('income', tx.type === 'income');
    document.getElementById('txDetailType').textContent = tx.note || typeLabel;

    const rows = [['Type', typeLabel]];
    if (tx.currency_orig !== 'IDR') {
      rows.push(['Original amount', formatOrig(tx.amount_orig, tx.currency_orig)]);
    }
    if (tx.transfer_group_id) {
      const pair = store.getTransferPair(tx);
      if (pair && pair.outTx && pair.inTx) {
        rows.push(['From', getAccountName(pair.outTx.account_code)]);
        rows.push(['To', getAccountName(pair.inTx.account_code)]);
      } else {
        rows.push(['Account', getAccountName(tx.account_code)]);
      }
    } else {
      rows.push(['Account', getAccountName(tx.account_code)]);
      rows.push([tx.type === 'income' ? 'Source' : 'Category', getCategoryLabel(tx.category, tx.type)]);
    }
    rows.push(['Note', tx.note || '—']);
    rows.push(['Date', formatShortDate(tx.tx_date)]);

    document.getElementById('txDetailBody').innerHTML = rows
      .map(([k, v]) => `<div class="detail-row"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`)
      .join('');

    const canEdit = tx.type !== 'adjust';
    document.getElementById('btnEditTx').classList.toggle('hidden', !canEdit);
    document.getElementById('btnDetailDone').classList.toggle('hidden', canEdit);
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

  document.getElementById('heroSavingBtn').addEventListener('click', () => openAdjustModal('bot'));
  document.getElementById('btnQuickExpense').addEventListener('click', () => openTxModal('expense'));
  document.getElementById('btnQuickIncome').addEventListener('click', () => openTxModal('income'));
  document.getElementById('btnQuickTransfer').addEventListener('click', () => openTxModal('transfer'));
  document.getElementById('btnOpenAdjust').addEventListener('click', () => openAdjustModal('personal'));
  document.getElementById('btnOpenSettings').addEventListener('click', openSettingsModal);
  document.getElementById('btnAddBill').addEventListener('click', () => openBillModal(null));

  document.querySelectorAll('#txTypeToggle .seg-btn').forEach((b) =>
    b.addEventListener('click', () => {
      ui.txForm.type = b.dataset.val;
      if (!ui.txForm.editId) {
        ui.txForm.manualCat = false;
        ui.txForm.category = ui.txForm.type === 'income' ? 'freelance' : 'food';
      }
      syncTxModalMode();
    })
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
    if (amount <= 0) return showToast('Enter an amount greater than 0');

    const payload = {
      type: ui.txForm.type,
      amount_orig: amount,
      currency_orig: cur,
      account_code: ui.txForm.account,
      to_account_code: ui.txForm.type === 'transfer' ? ui.txForm.toAccount : undefined,
      category: ui.txForm.category,
      note: document.getElementById('txNoteInput').value.trim(),
      tx_date: document.getElementById('txDateInput').value,
    };

    try {
      if (ui.txForm.editId) {
        await store.updateTransaction(ui.txForm.editId, payload);
        closeModal('txModal');
        haptic('success');
        renderAll();
        showToast('Entry updated');
      } else {
        await store.addTransaction(payload);
        closeModal('txModal');
        haptic('success');
        renderAll();
        showToast(
          ui.txForm.type === 'transfer'
            ? 'Funds moved'
            : ui.txForm.type === 'income'
            ? 'Balance added'
            : 'Expense saved'
        );
      }
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('txNoteInput').addEventListener('input', (e) => {
    if (ui.txForm.manualCat || ui.txForm.type === 'transfer') return;
    const guessed = inferCategory(e.target.value, ui.txForm.type);
    if (guessed && guessed !== ui.txForm.category) {
      ui.txForm.category = guessed;
      const cats = ui.txForm.type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
      renderPills('txCategoryPills', cats, ui.txForm.category, (v) => {
        ui.txForm.category = v;
        ui.txForm.manualCat = true;
      });
    }
  });

  document.getElementById('billDateInput').addEventListener('change', updateBillDateHint);
  document.getElementById('billNameInput').addEventListener('input', (e) => {
    if (ui.billForm.manualCat) return;
    const guessed = inferCategory(e.target.value, 'expense');
    if (guessed && BILL_CATEGORIES.some((c) => c.id === guessed) && guessed !== ui.billForm.category) {
      ui.billForm.category = guessed;
      renderPills('billCategoryPills', BILL_CATEGORIES, ui.billForm.category, (v) => {
        ui.billForm.category = v;
        ui.billForm.manualCat = true;
      });
    }
  });

  document.querySelectorAll('#billCycleToggle .seg-btn').forEach((b) =>
    b.addEventListener('click', () => {
      ui.billForm.cycle = b.dataset.val;
      const editId = document.getElementById('billEditId').value;
      if (!editId) {
        const today = (ui.summary && ui.summary.today) || new Date().toISOString().slice(0, 10);
        document.getElementById('billDateInput').value = addMonthsIso(today, ui.billForm.cycle === 'yearly' ? 12 : 1);
      }
      syncBillCycleUI();
    })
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
    if (amount <= 0) return showToast('Enter an amount greater than 0');

    const pickedDate = document.getElementById('billDateInput').value;
    const payload = {
      name: document.getElementById('billNameInput').value.trim(),
      amount_orig: amount,
      currency_orig: cur,
      cycle: ui.billForm.cycle,
      start_date: pickedDate || null,
      day_of_month: pickedDate ? Number(pickedDate.slice(8, 10)) : 1,
      month_of_year: ui.billForm.cycle === 'yearly' && pickedDate ? Number(pickedDate.slice(5, 7)) : null,
      account_code: ui.billForm.account,
      category: ui.billForm.category,
    };

    try {
      if (editId) {
        await store.updateBill(Number(editId), payload);
        showToast('Recurring item updated');
      } else {
        await store.addBill(payload);
        showToast('Recurring item added');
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
    showToast('Recurring item removed');
  });

  document.getElementById('payBillIdrInput').addEventListener('input', (e) => formatIntegerInput(e.target));
  document.getElementById('payBillForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const billId = Number(document.getElementById('payBillId').value);
    const amountIdr = parseNumeric(document.getElementById('payBillIdrInput').value, false);
    if (amountIdr <= 0) return showToast('Enter the IDR amount charged');
    try {
      await store.payBill(billId, {
        amount_idr: amountIdr,
        account_code: ui.payBillAccount,
        tx_date: document.getElementById('payBillDateInput').value,
      });
      closeModal('payBillModal');
      haptic('success');
      renderAll();
      showToast('Payment recorded');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btnMarkSettledOnly').addEventListener('click', async () => {
    const billId = Number(document.getElementById('payBillId').value);
    if (!billId) return;
    try {
      await store.markBillSettled(billId);
      closeModal('payBillModal');
      haptic('success');
      renderAll();
      showToast('Marked settled · balance unchanged');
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
    showToast('Balance reconciled');
  });

  document.getElementById('btnEditTx').addEventListener('click', () => {
    if (!ui.selectedTxId) return;
    openEditTxModal(ui.selectedTxId);
  });

  document.getElementById('btnConfirmDeleteTx').addEventListener('click', async () => {
    if (!ui.selectedTxId) return;
    await store.deleteTransaction(ui.selectedTxId);
    closeModal('txDetailModal');
    haptic('success');
    renderAll();
    showToast('Entry deleted & balance reverted');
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
    showToast('FX rates updated');
  });

  document.getElementById('btnExportBackup').addEventListener('click', async () => {
    const json = store.exportJson();
    try {
      await navigator.clipboard.writeText(json);
      showToast('Backup JSON copied');
    } catch {
      document.getElementById('importBox').classList.remove('hidden');
      document.getElementById('importTextarea').value = json;
      showToast('Copy backup JSON below');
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
      showToast('Backup restored');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btnClearCatFilter').addEventListener('click', () => {
    ui.filterCategory = null;
    haptic('light');
    renderAll();
  });

  document.querySelectorAll('#typeFilters .chip').forEach((chip) =>
    chip.addEventListener('click', () => {
      ui.filterType = chip.dataset.type;
      if (ui.filterType !== 'expense') {
        ui.filterCategory = null;
      }
      syncTypeFilterChips();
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
    .catch((err) => showToast(err.message || 'Failed to load data'));
})();
