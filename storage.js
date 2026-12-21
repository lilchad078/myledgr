(function (root) {
  'use strict';

  // Safe chunk size in UTF-8 bytes (Telegram CloudStorage limit is 4096 bytes per value)
  const MAX_CHUNK_BYTES = 3200;
  const DEFAULT_TZ = 'Asia/Makassar';
  const SAVING_ACCOUNT_CODE = 'bot';

  // Legacy account codes (personal, warung, bot, ops) are preserved so existing
  // Telegram CloudStorage balances and transactions migrate seamlessly.
  const DEFAULT_ACCOUNTS = [
    { code: 'personal', name: 'Personal', subtitle: 'Everyday', color: '#E4E4E7', balance_idr: 0 },
    { code: 'warung', name: 'Business', subtitle: 'Work & ventures', color: '#D4A373', balance_idr: 0 },
    { code: 'bot', name: 'Saving', subtitle: 'Reserve', color: '#6EE7B7', balance_idr: 0 },
    { code: 'ops', name: 'Apple Pay', subtitle: 'Cards & tap', color: '#94A3B8', balance_idr: 0 },
  ];

  const ACCOUNT_ORDER = ['personal', 'warung', 'bot', 'ops'];

  const LEGACY_ACCOUNT_NAMES = {
    personal: ['Personal'],
    warung: ['Warung', 'Business'],
    bot: ['Bot', 'Capital', 'Saving'],
    ops: ['Ops', 'Operations', 'Apple Pay'],
  };

  const LEGACY_ACCOUNT_SUBTITLES = {
    personal: ['Everyday'],
    warung: ['Commerce', 'Work & ventures'],
    bot: ['Bots & reserve', 'Reserve'],
    ops: ['Tools & stack', 'Cards & tap'],
  };

  const LEGACY_COLORS = new Set(['#38BDF8', '#F59E0B', '#A78BFA', '#34D399']);

  const EXPENSE_CATEGORY_MAP = {
    food: 'food',
    dining: 'food',
    makan: 'food',
    living: 'living',
    kost: 'living',
    wellness: 'wellness',
    gym: 'wellness',
    subscriptions: 'subscriptions',
    langganan: 'subscriptions',
    software: 'subscriptions',
    ops: 'subscriptions',
    business: 'business',
    warung: 'business',
    lifestyle: 'lifestyle',
    mobility: 'lifestyle',
    transport: 'lifestyle',
    other: 'lifestyle',
    lainnya: 'lifestyle',
  };

  const INCOME_CATEGORY_MAP = {
    freelance: 'freelance',
    proyek: 'freelance',
    revenue: 'revenue',
    business: 'revenue',
    omzet_warung: 'revenue',
    returns: 'returns',
    trading: 'returns',
    bot: 'returns',
    other_income: 'other_income',
    pemasukan: 'other_income',
    salary: 'other_income',
    gaji: 'other_income',
  };

  function normalizeCategory(cat, type = 'expense') {
    const key = String(cat || '').trim().toLowerCase();
    if (type === 'transfer_in' || type === 'transfer_out' || type === 'transfer') return 'transfer';
    if (type === 'adjust') return 'reconciliation';
    if (type === 'income') {
      return INCOME_CATEGORY_MAP[key] || 'other_income';
    }
    return EXPENSE_CATEGORY_MAP[key] || 'lifestyle';
  }

  const DEFAULT_META = {
    v: 2,
    fx: { IDR: 1, USD: 16500, SGD: 12300 },
    nextTxId: 1,
    nextBillId: 1,
    billChunks: 0,
    txChunks: 0,
  };

  function normalizeAccounts(list) {
    if (!Array.isArray(list) || !list.length) {
      return JSON.parse(JSON.stringify(DEFAULT_ACCOUNTS));
    }
    const defaultsByCode = new Map(DEFAULT_ACCOUNTS.map((a) => [a.code, a]));
    const mapped = list.map((acc) => {
      const def = defaultsByCode.get(acc.code);
      if (!def) return { ...acc, balance_idr: Number(acc.balance_idr) || 0 };
      const legacyNames = LEGACY_ACCOUNT_NAMES[acc.code] || [];
      const legacySubs = LEGACY_ACCOUNT_SUBTITLES[acc.code] || [];
      const shouldRename = !acc.name || legacyNames.includes(acc.name);
      const shouldResub = !acc.subtitle || legacySubs.includes(acc.subtitle);
      const shouldRecolor = !acc.color || LEGACY_COLORS.has(String(acc.color).toUpperCase());
      return {
        ...def,
        ...acc,
        name: shouldRename ? def.name : acc.name,
        subtitle: shouldResub ? def.subtitle : acc.subtitle,
        color: shouldRecolor ? def.color : acc.color,
        balance_idr: Number(acc.balance_idr) || 0,
      };
    });

    // Ensure any missing default account exists and keep canonical display order
    const byCode = new Map(mapped.map((a) => [a.code, a]));
    for (const def of DEFAULT_ACCOUNTS) {
      if (!byCode.has(def.code)) {
        mapped.push(JSON.parse(JSON.stringify(def)));
      }
    }
    return mapped.sort((a, b) => {
      const ia = ACCOUNT_ORDER.indexOf(a.code);
      const ib = ACCOUNT_ORDER.indexOf(b.code);
      if (ia === -1 && ib === -1) return 0;
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    });
  }

  function getDateParts(date = new Date(), tz = DEFAULT_TZ) {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const map = {};
    for (const p of fmt.formatToParts(date)) {
      if (p.type !== 'literal') map[p.type] = p.value;
    }
    return {
      year: Number(map.year),
      month: Number(map.month),
      day: Number(map.day),
      isoDate: `${map.year}-${map.month}-${map.day}`,
      yearMonth: `${map.year}-${map.month}`,
    };
  }

  function daysInMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
  }

  function addMonthsParts(year, month, delta) {
    const d = new Date(Date.UTC(year, month - 1 + delta, 1));
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
  }

  function computeBillDue(bill, todayParts) {
    const { year, month, day } = todayParts;
    const todayUtc = Date.UTC(year, month - 1, day);

    if (bill.cycle === 'yearly') {
      const targetMonth = Math.min(12, Math.max(1, Number(bill.month_of_year) || 1));
      const thisYearDay = Math.min(Number(bill.day_of_month) || 1, daysInMonth(year, targetMonth));
      const thisYearIso = `${year}-${String(targetMonth).padStart(2, '0')}-${String(thisYearDay).padStart(2, '0')}`;

      let baseYear = year;
      if (bill.start_date && /^\d{4}-\d{2}-\d{2}$/.test(bill.start_date)) {
        const startYear = Number(bill.start_date.slice(0, 4));
        if (startYear > baseYear) baseYear = startYear;
      } else if (bill.created_at && String(bill.created_at).slice(0, 10) > thisYearIso) {
        baseYear = year + 1;
      }

      const periodKey = String(baseYear);
      const isPaid = bill.last_paid_period === periodKey;
      const targetYear = isPaid ? baseYear + 1 : baseYear;
      const clampedDay = Math.min(Number(bill.day_of_month) || 1, daysInMonth(targetYear, targetMonth));
      const dueUtc = Date.UTC(targetYear, targetMonth - 1, clampedDay);
      const daysUntil = Math.round((dueUtc - todayUtc) / 86400000);
      return {
        periodKey,
        isPaid,
        dueDate: `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`,
        daysUntil,
        isOverdue: !isPaid && daysUntil < 0,
      };
    }

    const thisMonthDay = Math.min(Number(bill.day_of_month) || 1, daysInMonth(year, month));
    const thisMonthIso = `${year}-${String(month).padStart(2, '0')}-${String(thisMonthDay).padStart(2, '0')}`;
    const currentYm = `${year}-${String(month).padStart(2, '0')}`;

    let baseYear = year;
    let baseMonth = month;
    if (bill.start_date && /^\d{4}-\d{2}-\d{2}$/.test(bill.start_date)) {
      const startYm = bill.start_date.slice(0, 7);
      if (startYm > currentYm) {
        baseYear = Number(bill.start_date.slice(0, 4));
        baseMonth = Number(bill.start_date.slice(5, 7));
      }
    } else if (bill.created_at && String(bill.created_at).slice(0, 10) > thisMonthIso) {
      const next = addMonthsParts(year, month, 1);
      baseYear = next.year;
      baseMonth = next.month;
    }

    const periodKey = `${baseYear}-${String(baseMonth).padStart(2, '0')}`;
    const isPaid = bill.last_paid_period === periodKey;
    let targetYear = baseYear;
    let targetMonth = baseMonth;
    if (isPaid) {
      const next = addMonthsParts(baseYear, baseMonth, 1);
      targetYear = next.year;
      targetMonth = next.month;
    }
    const clampedDay = Math.min(Number(bill.day_of_month) || 1, daysInMonth(targetYear, targetMonth));
    const dueUtc = Date.UTC(targetYear, targetMonth - 1, clampedDay);
    const daysUntil = Math.round((dueUtc - todayUtc) / 86400000);
    return {
      periodKey,
      isPaid,
      dueDate: `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`,
      daysUntil,
      isOverdue: !isPaid && daysUntil < 0,
    };
  }

  function normalizeStartDate(rawDate, cycle, todayParts) {
    if (!rawDate || !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) return null;
    let [y, m, d] = rawDate.split('-').map(Number);
    const todayIso = todayParts.isoDate;
    let iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (iso < todayIso) {
      if (cycle === 'yearly') {
        while (iso < todayIso) {
          y += 1;
          const clamped = Math.min(d, daysInMonth(y, m));
          iso = `${y}-${String(m).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
        }
      } else {
        while (iso < todayIso) {
          const next = addMonthsParts(y, m, 1);
          y = next.year;
          m = next.month;
          const clamped = Math.min(d, daysInMonth(y, m));
          iso = `${y}-${String(m).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
        }
      }
    }
    return iso;
  }

  function splitUtf8Chunks(str, maxBytes = MAX_CHUNK_BYTES) {
    if (!str) return [''];
    const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
    const chunks = [];
    let current = '';
    let currentBytes = 0;

    for (const ch of str) {
      const b = encoder ? encoder.encode(ch).length : Buffer.byteLength(ch, 'utf8');
      if (currentBytes + b > maxBytes && current.length > 0) {
        chunks.push(current);
        current = ch;
        currentBytes = b;
      } else {
        current += ch;
        currentBytes += b;
      }
    }
    if (current.length > 0) chunks.push(current);
    return chunks;
  }

  function createKvAdapter(customAdapter) {
    if (customAdapter) return customAdapter;

    const tg = root.Telegram && root.Telegram.WebApp;
    const hasCloud =
      tg &&
      tg.CloudStorage &&
      typeof tg.CloudStorage.getItems === 'function' &&
      (!tg.isVersionAtLeast || tg.isVersionAtLeast('6.9'));

    if (hasCloud) {
      const cs = tg.CloudStorage;
      return {
        mode: 'telegram_cloud',
        getItems(keys) {
          return new Promise((resolve, reject) => {
            if (!keys.length) return resolve({});
            cs.getItems(keys, (err, values) => (err ? reject(new Error(String(err))) : resolve(values || {})));
          });
        },
        setItem(key, value) {
          return new Promise((resolve, reject) => {
            cs.setItem(key, value, (err) => (err ? reject(new Error(String(err))) : resolve(true)));
          });
        },
        removeItems(keys) {
          return new Promise((resolve, reject) => {
            if (!keys.length) return resolve(true);
            cs.removeItems(keys, (err) => (err ? reject(new Error(String(err))) : resolve(true)));
          });
        },
      };
    }

    // Fallback: browser localStorage
    const store = root.localStorage;
    return {
      mode: 'browser_local',
      async getItems(keys) {
        const out = {};
        for (const k of keys) {
          const v = store ? store.getItem(k) : null;
          if (v !== null && v !== undefined) out[k] = v;
        }
        return out;
      },
      async setItem(key, value) {
        if (store) store.setItem(key, value);
        return true;
      },
      async removeItems(keys) {
        if (store) keys.forEach((k) => store.removeItem(k));
        return true;
      },
    };
  }

  class LedgerStore {
    constructor(customAdapter) {
      this.kv = createKvAdapter(customAdapter);
      this.meta = JSON.parse(JSON.stringify(DEFAULT_META));
      this.accounts = JSON.parse(JSON.stringify(DEFAULT_ACCOUNTS));
      this.bills = [];
      this.transactions = [];
      this.loaded = false;
    }

    get mode() {
      return this.kv.mode;
    }

    async load() {
      const base = await this.kv.getItems(['ledger_meta', 'ledger_accounts']);
      if (base.ledger_meta) {
        try {
          const parsed = JSON.parse(base.ledger_meta);
          this.meta = {
            ...DEFAULT_META,
            ...parsed,
            fx: { ...DEFAULT_META.fx, ...(parsed.fx || {}) },
          };
        } catch {}
      }
      if (base.ledger_accounts) {
        try {
          const parsedAcc = JSON.parse(base.ledger_accounts);
          this.accounts = normalizeAccounts(parsedAcc);
        } catch {}
      }

      const chunkKeys = [];
      for (let i = 0; i < (this.meta.billChunks || 0); i++) chunkKeys.push(`ledger_bills_${i}`);
      for (let i = 0; i < (this.meta.txChunks || 0); i++) chunkKeys.push(`ledger_tx_${i}`);

      if (chunkKeys.length) {
        const values = await this.kv.getItems(chunkKeys);
        if (this.meta.billChunks > 0) {
          let rawBills = '';
          for (let i = 0; i < this.meta.billChunks; i++) rawBills += values[`ledger_bills_${i}`] || '';
          try {
            this.bills = rawBills ? JSON.parse(rawBills) : [];
          } catch {
            this.bills = [];
          }
        }
        if (this.meta.txChunks > 0) {
          let rawTx = '';
          for (let i = 0; i < this.meta.txChunks; i++) rawTx += values[`ledger_tx_${i}`] || '';
          try {
            this.transactions = rawTx ? JSON.parse(rawTx) : [];
          } catch {
            this.transactions = [];
          }
        }
      }

      this.loaded = true;
      return this.getSummary();
    }

    async _writeChunked(prefix, data, prevCount) {
      const serialized = JSON.stringify(data);
      const chunks = splitUtf8Chunks(serialized, MAX_CHUNK_BYTES);
      for (let i = 0; i < chunks.length; i++) {
        await this.kv.setItem(`${prefix}_${i}`, chunks[i]);
      }
      if (prevCount > chunks.length) {
        const stale = [];
        for (let i = chunks.length; i < prevCount; i++) stale.push(`${prefix}_${i}`);
        await this.kv.removeItems(stale);
      }
      return chunks.length;
    }

    async save({ saveAccounts = true, saveBills = true, saveTx = true } = {}) {
      if (saveAccounts) {
        await this.kv.setItem('ledger_accounts', JSON.stringify(this.accounts));
      }
      if (saveBills) {
        this.meta.billChunks = await this._writeChunked('ledger_bills', this.bills, this.meta.billChunks || 0);
      }
      if (saveTx) {
        this.meta.txChunks = await this._writeChunked('ledger_tx', this.transactions, this.meta.txChunks || 0);
      }
      await this.kv.setItem('ledger_meta', JSON.stringify(this.meta));
    }

    getAccount(code) {
      const acc = this.accounts.find((a) => a.code === code);
      if (!acc) throw new Error(`Account not found: ${code}`);
      return acc;
    }

    toIdr(amountOrig, currency, customFx) {
      const cur = (currency || 'IDR').toUpperCase();
      if (cur === 'IDR') return { fxRate: 1, amountIdr: Math.round(Number(amountOrig)) };
      const rate = customFx && Number(customFx) > 0 ? Number(customFx) : Number(this.meta.fx[cur]) || 1;
      return { fxRate: rate, amountIdr: Math.round(Number(amountOrig) * rate) };
    }

    getTransferPair(tx) {
      if (!tx || !tx.transfer_group_id) return null;
      const pair = this.transactions.filter((t) => t.transfer_group_id === tx.transfer_group_id);
      const outTx = pair.find((t) => t.type === 'transfer_out') || null;
      const inTx = pair.find((t) => t.type === 'transfer_in') || null;
      return { outTx, inTx };
    }

    async addTransaction({
      type,
      amount_orig,
      currency_orig = 'IDR',
      amount_idr,
      account_code = 'personal',
      to_account_code,
      category,
      note = '',
      bill_id = null,
      bill_period = null,
      tx_date,
    }) {
      const today = getDateParts();
      const effectiveDate = tx_date && /^\d{4}-\d{2}-\d{2}$/.test(tx_date) ? tx_date : today.isoDate;
      const cleanOrig = Number(amount_orig);
      if (!Number.isFinite(cleanOrig) || cleanOrig <= 0) throw new Error('Enter an amount greater than 0');

      const cur = String(currency_orig || 'IDR').toUpperCase();
      let finalIdr;
      let finalFxRate;
      if (amount_idr !== undefined && amount_idr !== null && Number(amount_idr) > 0) {
        finalIdr = Math.round(Number(amount_idr));
        finalFxRate = cur === 'IDR' ? 1 : Number((finalIdr / cleanOrig).toFixed(2));
      } else {
        const conv = this.toIdr(cleanOrig, cur);
        finalIdr = conv.amountIdr;
        finalFxRate = conv.fxRate;
      }

      const now = new Date().toISOString();

      if (type === 'transfer') {
        if (!to_account_code || to_account_code === account_code) {
          throw new Error('Select a different destination account');
        }
        const fromAcc = this.getAccount(account_code);
        const toAcc = this.getAccount(to_account_code);
        const groupId = `tr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const cleanNote = note.trim() || `${fromAcc.name} to ${toAcc.name}`;

        const outTx = {
          id: this.meta.nextTxId++,
          type: 'transfer_out',
          amount_orig: cleanOrig,
          currency_orig: cur,
          fx_rate: finalFxRate,
          amount_idr: finalIdr,
          account_code,
          category: 'transfer',
          note: cleanNote,
          bill_id: null,
          transfer_group_id: groupId,
          is_adjust: 0,
          tx_date: effectiveDate,
          created_at: now,
        };
        const inTx = {
          ...outTx,
          id: this.meta.nextTxId++,
          type: 'transfer_in',
          account_code: to_account_code,
        };

        this.transactions.unshift(inTx, outTx);
        fromAcc.balance_idr -= finalIdr;
        toAcc.balance_idr += finalIdr;
        await this.save({ saveAccounts: true, saveBills: false, saveTx: true });
        return outTx;
      }

      if (!['expense', 'income'].includes(type)) throw new Error('Invalid transaction type');
      const acc = this.getAccount(account_code);
      const tx = {
        id: this.meta.nextTxId++,
        type,
        amount_orig: cleanOrig,
        currency_orig: cur,
        fx_rate: finalFxRate,
        amount_idr: finalIdr,
        account_code,
        category: normalizeCategory(category, type),
        note: note.trim(),
        bill_id,
        bill_period,
        transfer_group_id: null,
        is_adjust: 0,
        tx_date: effectiveDate,
        created_at: now,
      };

      this.transactions.unshift(tx);
      acc.balance_idr += type === 'income' ? finalIdr : -finalIdr;
      await this.save({ saveAccounts: true, saveBills: false, saveTx: true });
      return tx;
    }

    async updateTransaction(id, fields) {
      const txId = Number(id);
      const tx = this.transactions.find((t) => t.id === txId);
      if (!tx) throw new Error('Entry not found');
      if (tx.type === 'adjust') throw new Error('Reconciliation entries cannot be edited directly');

      const cleanOrig = Number(fields.amount_orig);
      if (!Number.isFinite(cleanOrig) || cleanOrig <= 0) throw new Error('Enter an amount greater than 0');

      const cur = String(fields.currency_orig || tx.currency_orig || 'IDR').toUpperCase();
      let finalIdr;
      let finalFxRate;
      if (fields.amount_idr !== undefined && fields.amount_idr !== null && Number(fields.amount_idr) > 0) {
        finalIdr = Math.round(Number(fields.amount_idr));
        finalFxRate = cur === 'IDR' ? 1 : Number((finalIdr / cleanOrig).toFixed(2));
      } else if (
        cleanOrig === Number(tx.amount_orig) &&
        cur === String(tx.currency_orig || 'IDR').toUpperCase() &&
        Number(tx.amount_idr) > 0
      ) {
        finalIdr = Math.round(Number(tx.amount_idr));
        finalFxRate = Number(tx.fx_rate) || 1;
      } else {
        const conv = this.toIdr(cleanOrig, cur);
        finalIdr = conv.amountIdr;
        finalFxRate = conv.fxRate;
      }

      const effectiveDate =
        fields.tx_date && /^\d{4}-\d{2}-\d{2}$/.test(fields.tx_date) ? fields.tx_date : tx.tx_date;

      // Transfer pair edit
      if (tx.transfer_group_id) {
        const pair = this.getTransferPair(tx);
        if (!pair || !pair.outTx || !pair.inTx) throw new Error('Transfer pair is incomplete');
        const newFromCode = fields.account_code || pair.outTx.account_code;
        const newToCode = fields.to_account_code || pair.inTx.account_code;
        if (newFromCode === newToCode) throw new Error('Select a different destination account');

        const oldFromAcc = this.getAccount(pair.outTx.account_code);
        const oldToAcc = this.getAccount(pair.inTx.account_code);
        const newFromAcc = this.getAccount(newFromCode);
        const newToAcc = this.getAccount(newToCode);

        // Revert old balances
        oldFromAcc.balance_idr += Number(pair.outTx.amount_idr);
        oldToAcc.balance_idr -= Number(pair.inTx.amount_idr);

        const cleanNote =
          fields.note !== undefined && String(fields.note).trim()
            ? String(fields.note).trim()
            : `${newFromAcc.name} to ${newToAcc.name}`;

        pair.outTx.account_code = newFromCode;
        pair.inTx.account_code = newToCode;
        for (const item of [pair.outTx, pair.inTx]) {
          item.amount_orig = cleanOrig;
          item.currency_orig = cur;
          item.fx_rate = finalFxRate;
          item.amount_idr = finalIdr;
          item.note = cleanNote;
          item.tx_date = effectiveDate;
        }

        // Apply new balances
        newFromAcc.balance_idr -= finalIdr;
        newToAcc.balance_idr += finalIdr;

        await this.save({ saveAccounts: true, saveBills: false, saveTx: true });
        return pair.outTx;
      }

      // Expense / Income edit
      const nextType = fields.type && ['expense', 'income'].includes(fields.type) ? fields.type : tx.type;
      const newAccCode = fields.account_code || tx.account_code;
      const oldAcc = this.getAccount(tx.account_code);
      const newAcc = this.getAccount(newAccCode);

      // Revert old balance effect
      if (tx.type === 'income') oldAcc.balance_idr -= Number(tx.amount_idr);
      else if (tx.type === 'expense') oldAcc.balance_idr += Number(tx.amount_idr);

      tx.type = nextType;
      tx.amount_orig = cleanOrig;
      tx.currency_orig = cur;
      tx.fx_rate = finalFxRate;
      tx.amount_idr = finalIdr;
      tx.account_code = newAccCode;
      tx.category = normalizeCategory(fields.category !== undefined ? fields.category : tx.category, nextType);
      tx.note = fields.note !== undefined ? String(fields.note).trim() : tx.note;
      tx.tx_date = effectiveDate;

      // Apply new balance effect
      newAcc.balance_idr += nextType === 'income' ? finalIdr : -finalIdr;

      await this.save({ saveAccounts: true, saveBills: false, saveTx: true });
      return tx;
    }

    async deleteTransaction(id) {
      const txId = Number(id);
      const tx = this.transactions.find((t) => t.id === txId);
      if (!tx) throw new Error('Entry not found');

      let billTouched = false;
      if (tx.transfer_group_id) {
        const pair = this.transactions.filter((t) => t.transfer_group_id === tx.transfer_group_id);
        for (const item of pair) {
          const acc = this.getAccount(item.account_code);
          acc.balance_idr += item.type === 'transfer_in' ? -item.amount_idr : item.amount_idr;
        }
        this.transactions = this.transactions.filter((t) => t.transfer_group_id !== tx.transfer_group_id);
      } else {
        const acc = this.getAccount(tx.account_code);
        if (tx.type === 'income') acc.balance_idr -= tx.amount_idr;
        else if (tx.type === 'expense') acc.balance_idr += tx.amount_idr;
        else if (tx.type === 'adjust') acc.balance_idr -= tx.amount_idr;

        this.transactions = this.transactions.filter((t) => t.id !== txId);

        if (tx.bill_id) {
          const bill = this.bills.find((b) => b.id === tx.bill_id);
          if (bill) {
            const txPeriod = tx.bill_period || (bill.cycle === 'yearly' ? tx.tx_date.slice(0, 4) : tx.tx_date.slice(0, 7));
            if (bill.last_paid_period === txPeriod) {
              bill.last_paid_period = null;
              billTouched = true;
            }
          }
        }
      }

      await this.save({ saveAccounts: true, saveBills: billTouched, saveTx: true });
      return true;
    }

    async adjustBalance({ account_code, actual_balance_idr, note = 'Balance reconciliation' }) {
      const acc = this.getAccount(account_code);
      const actual = Math.round(Number(actual_balance_idr));
      if (!Number.isFinite(actual)) throw new Error('Invalid balance amount');
      const diff = actual - Number(acc.balance_idr);
      if (diff === 0) return { adjusted: false, diff: 0 };

      const today = getDateParts();
      this.transactions.unshift({
        id: this.meta.nextTxId++,
        type: 'adjust',
        amount_orig: diff,
        currency_orig: 'IDR',
        fx_rate: 1,
        amount_idr: diff,
        account_code,
        category: 'reconciliation',
        note: note.trim() || 'Balance reconciliation',
        bill_id: null,
        transfer_group_id: null,
        is_adjust: 1,
        tx_date: today.isoDate,
        created_at: new Date().toISOString(),
      });
      acc.balance_idr = actual;
      await this.save({ saveAccounts: true, saveBills: false, saveTx: true });
      return { adjusted: true, diff };
    }

    getBills() {
      const today = getDateParts();
      const fx = this.meta.fx;
      return this.bills
        .map((bill) => {
          const rate = fx[bill.currency_orig] || 1;
          const estimated_idr = Math.round(Number(bill.amount_orig) * rate);
          const monthly_equivalent_idr =
            bill.cycle === 'yearly' ? Math.round(estimated_idr / 12) : estimated_idr;
          return {
            ...bill,
            category: normalizeCategory(bill.category, 'expense'),
            estimated_idr,
            monthly_equivalent_idr,
            ...computeBillDue(bill, today),
          };
        })
        .sort((a, b) => (a.cycle === b.cycle ? a.day_of_month - b.day_of_month : a.cycle === 'monthly' ? -1 : 1));
    }

    async addBill({
      name,
      amount_orig,
      currency_orig = 'IDR',
      cycle = 'monthly',
      day_of_month = 1,
      month_of_year = null,
      start_date = null,
      account_code = 'personal',
      category = 'subscriptions',
    }) {
      if (!name || !name.trim()) throw new Error('Enter a name for this recurring item');
      const amt = Number(amount_orig);
      if (!Number.isFinite(amt) || amt <= 0) throw new Error('Amount must be greater than 0');
      this.getAccount(account_code);

      const cleanCycle = cycle === 'yearly' ? 'yearly' : 'monthly';
      const today = getDateParts();
      const normalizedStart = normalizeStartDate(start_date, cleanCycle, today);
      let finalDay = Math.min(31, Math.max(1, Math.round(Number(day_of_month) || 1)));
      let finalMonth =
        cleanCycle === 'yearly' ? Math.min(12, Math.max(1, Math.round(Number(month_of_year) || 1))) : null;

      if (start_date && /^\d{4}-\d{2}-\d{2}$/.test(start_date)) {
        finalDay = Number(start_date.slice(8, 10));
        if (cleanCycle === 'yearly') finalMonth = Number(start_date.slice(5, 7));
      }

      const bill = {
        id: this.meta.nextBillId++,
        name: name.trim(),
        amount_orig: amt,
        currency_orig: String(currency_orig || 'IDR').toUpperCase(),
        cycle: cleanCycle,
        day_of_month: finalDay,
        month_of_year: finalMonth,
        start_date: normalizedStart,
        account_code,
        category: normalizeCategory(category, 'expense'),
        last_paid_period: null,
        created_at: new Date().toISOString(),
      };
      this.bills.push(bill);
      await this.save({ saveAccounts: false, saveBills: true, saveTx: false });
      return bill;
    }

    async updateBill(id, fields) {
      const bill = this.bills.find((b) => b.id === Number(id));
      if (!bill) throw new Error('Recurring item not found');
      if (fields.name !== undefined) bill.name = String(fields.name).trim();
      if (fields.amount_orig !== undefined) bill.amount_orig = Number(fields.amount_orig);
      if (fields.currency_orig !== undefined) bill.currency_orig = String(fields.currency_orig).toUpperCase();
      if (fields.cycle !== undefined) bill.cycle = fields.cycle === 'yearly' ? 'yearly' : 'monthly';
      if (fields.start_date !== undefined && fields.start_date && /^\d{4}-\d{2}-\d{2}$/.test(fields.start_date)) {
        const today = getDateParts();
        bill.day_of_month = Number(fields.start_date.slice(8, 10));
        bill.month_of_year = bill.cycle === 'yearly' ? Number(fields.start_date.slice(5, 7)) : null;
        bill.start_date = normalizeStartDate(fields.start_date, bill.cycle, today);
      } else {
        if (fields.day_of_month !== undefined) {
          bill.day_of_month = Math.min(31, Math.max(1, Math.round(Number(fields.day_of_month) || 1)));
        }
        bill.month_of_year =
          bill.cycle === 'yearly'
            ? Math.min(12, Math.max(1, Math.round(Number(fields.month_of_year ?? bill.month_of_year ?? 1))))
            : null;
      }
      if (fields.account_code !== undefined) {
        this.getAccount(fields.account_code);
        bill.account_code = fields.account_code;
      }
      if (fields.category !== undefined) bill.category = normalizeCategory(fields.category, 'expense');

      await this.save({ saveAccounts: false, saveBills: true, saveTx: false });
      return bill;
    }

    async deleteBill(id) {
      this.bills = this.bills.filter((b) => b.id !== Number(id));
      await this.save({ saveAccounts: false, saveBills: true, saveTx: false });
    }

    async payBill(id, { amount_idr, account_code, tx_date } = {}) {
      const bill = this.bills.find((b) => b.id === Number(id));
      if (!bill) throw new Error('Recurring item not found');
      const today = getDateParts();
      const due = computeBillDue(bill, today);

      const tx = await this.addTransaction({
        type: 'expense',
        amount_orig: bill.amount_orig,
        currency_orig: bill.currency_orig,
        amount_idr: amount_idr ? Math.round(Number(amount_idr)) : undefined,
        account_code: account_code || bill.account_code,
        category: normalizeCategory(bill.category, 'expense'),
        note: `${bill.name} · ${bill.cycle === 'yearly' ? 'Annual' : 'Monthly'}`,
        bill_id: bill.id,
        bill_period: due.periodKey,
        tx_date: tx_date || today.isoDate,
      });

      bill.last_paid_period = due.periodKey;
      await this.save({ saveAccounts: false, saveBills: true, saveTx: false });
      return tx;
    }

    async markBillSettled(id) {
      const bill = this.bills.find((b) => b.id === Number(id));
      if (!bill) throw new Error('Recurring item not found');
      const today = getDateParts();
      const due = computeBillDue(bill, today);
      bill.last_paid_period = due.periodKey;
      await this.save({ saveAccounts: false, saveBills: true, saveTx: false });
      return bill;
    }

    async updateFxRates({ USD, SGD }) {
      if (USD && Number(USD) > 0) this.meta.fx.USD = Math.round(Number(USD));
      if (SGD && Number(SGD) > 0) this.meta.fx.SGD = Math.round(Number(SGD));
      await this.save({ saveAccounts: false, saveBills: false, saveTx: false });
    }

    getTransactions({ month, type = 'all', account = 'all', category = 'all' } = {}) {
      return this.transactions
        .filter((tx) => {
          if (month && tx.tx_date.slice(0, 7) !== month) return false;
          if (account !== 'all' && tx.account_code !== account) return false;
          if (type !== 'all') {
            if (type === 'transfer') {
              if (tx.type !== 'transfer_out' && tx.type !== 'transfer_in') return false;
            } else if (tx.type !== type) {
              return false;
            }
          }
          if (category && category !== 'all') {
            if (tx.type !== 'expense') return false;
            if (normalizeCategory(tx.category, 'expense') !== category) return false;
          }
          return true;
        })
        .sort((a, b) => (a.tx_date === b.tx_date ? b.id - a.id : b.tx_date.localeCompare(a.tx_date)));
    }

    getSummary(month) {
      const today = getDateParts();
      const targetMonth = month && /^\d{4}-\d{2}$/.test(month) ? month : today.yearMonth;
      const totalBalanceIdr = this.accounts.reduce((s, a) => s + Number(a.balance_idr), 0);
      const savingAcc = this.accounts.find((a) => a.code === SAVING_ACCOUNT_CODE);
      const savingBalanceIdr = savingAcc ? Number(savingAcc.balance_idr) : 0;
      const availableBalanceIdr = totalBalanceIdr - savingBalanceIdr;

      let monthIncomeIdr = 0;
      let monthExpenseIdr = 0;
      const catMap = new Map();

      for (const tx of this.transactions) {
        if (tx.is_adjust || tx.tx_date.slice(0, 7) !== targetMonth) continue;
        if (tx.type === 'income') monthIncomeIdr += Number(tx.amount_idr);
        else if (tx.type === 'expense') {
          monthExpenseIdr += Number(tx.amount_idr);
          const canonCat = normalizeCategory(tx.category, 'expense');
          catMap.set(canonCat, (catMap.get(canonCat) || 0) + Number(tx.amount_idr));
        }
      }

      const categoryBreakdown = [...catMap.entries()]
        .map(([category, total_idr]) => ({ category, total_idr }))
        .sort((a, b) => b.total_idr - a.total_idr);

      const bills = this.getBills();
      const monthly = bills.filter((b) => b.cycle === 'monthly');
      const yearly = bills.filter((b) => b.cycle === 'yearly');
      const monthlyFixedTotalIdr = monthly.reduce((s, b) => s + b.estimated_idr, 0);
      const yearlyFixedTotalIdr = yearly.reduce((s, b) => s + b.estimated_idr, 0);

      return {
        today: today.isoDate,
        month: targetMonth,
        totalBalanceIdr,
        availableBalanceIdr,
        savingBalanceIdr,
        accounts: this.accounts,
        monthIncomeIdr,
        monthExpenseIdr,
        monthNetIdr: monthIncomeIdr - monthExpenseIdr,
        categoryBreakdown,
        bills,
        billsSummary: {
          monthlyCount: monthly.length,
          yearlyCount: yearly.length,
          monthlyFixedTotalIdr,
          yearlyFixedTotalIdr,
          combinedMonthlyCommitmentIdr: monthlyFixedTotalIdr + Math.round(yearlyFixedTotalIdr / 12),
        },
        upcomingBills: bills.filter((b) => !b.isPaid).sort((a, b) => a.daysUntil - b.daysUntil),
        recentTransactions: this.getTransactions({}).slice(0, 6),
        fxRates: { ...this.meta.fx },
      };
    }

    exportJson() {
      return JSON.stringify(
        {
          app: 'ledger',
          v: 2,
          exported_at: new Date().toISOString(),
          fx: this.meta.fx,
          accounts: this.accounts,
          bills: this.bills,
          transactions: this.transactions,
        },
        null,
        2
      );
    }

    async importJson(raw) {
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.app !== 'ledger' || !Array.isArray(parsed.accounts)) {
        throw new Error('Invalid Ledger backup format');
      }
      this.accounts = normalizeAccounts(parsed.accounts);
      this.bills = Array.isArray(parsed.bills) ? parsed.bills : [];
      this.transactions = Array.isArray(parsed.transactions) ? parsed.transactions : [];
      this.meta.fx = { ...DEFAULT_META.fx, ...(parsed.fx || {}) };
      this.meta.nextTxId = this.transactions.reduce((m, t) => Math.max(m, Number(t.id) || 0), 0) + 1;
      this.meta.nextBillId = this.bills.reduce((m, b) => Math.max(m, Number(b.id) || 0), 0) + 1;
      await this.save({ saveAccounts: true, saveBills: true, saveTx: true });
    }
  }

  root.LedgerStore = LedgerStore;
  root.LedgerNormalizeCategory = normalizeCategory;
  root._LedgerStorageTestHelpers = {
    splitUtf8Chunks,
    MAX_CHUNK_BYTES,
    normalizeAccounts,
    normalizeCategory,
    SAVING_ACCOUNT_CODE,
  };
})(typeof window !== 'undefined' ? window : globalThis);
