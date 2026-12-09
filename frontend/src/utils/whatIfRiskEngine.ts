import { DashboardCharts, DashboardSummary, RiskAlert, Transaction, TriggeredRule } from '../types';

export interface WhatIfConfig {
  highAmountThreshold: number;
  alertScoreCutoff: number;
  highRiskCutoff: number;
  watchlistVendors?: string[];
  watchlistBeneficiaries?: string[];
}

export const DEFAULT_WHAT_IF_CONFIG: WhatIfConfig = {
  highAmountThreshold: 50000,
  alertScoreCutoff: 25,
  highRiskCutoff: 60,
  watchlistVendors: ['Apex Bullion Exchange', 'Offshore Shell Holdings', 'Unverified Crypto Desk'],
  watchlistBeneficiaries: [],
};

export interface SimulatedEvaluation {
  transactions: Transaction[];
  alerts: RiskAlert[];
  summary: DashboardSummary;
  charts: DashboardCharts;
}

export interface SampleTxTemplate {
  account_id: string;
  amount: number;
  currency: string;
  transaction_type: 'debit' | 'credit';
  merchant: string;
  location: string;
  description: string;
}

const FALLBACK_TEMPLATES: SampleTxTemplate[] = [
  {
    account_id: 'DEMO-ACC-002',
    amount: 94500,
    currency: 'INR',
    transaction_type: 'debit',
    merchant: 'BluePeak Electronics',
    location: 'Bengaluru',
    description: 'High-value enterprise hardware purchase',
  },
  {
    account_id: 'DEMO-ACC-005',
    amount: 3450,
    currency: 'INR',
    transaction_type: 'debit',
    merchant: 'MetroRide Transit',
    location: 'Hyderabad',
    description: 'Late-night transit settlement',
  },
  {
    account_id: 'DEMO-ACC-008',
    amount: 68200,
    currency: 'INR',
    transaction_type: 'debit',
    merchant: 'Apex Bullion Exchange',
    location: 'Mumbai',
    description: 'Cross-city bullion settlement',
  },
  {
    account_id: 'DEMO-ACC-004',
    amount: 14800,
    currency: 'INR',
    transaction_type: 'debit',
    merchant: 'Unknown',
    location: 'Online',
    description: 'NA',
  },
  {
    account_id: 'DEMO-ACC-007',
    amount: 12450,
    currency: 'INR',
    transaction_type: 'credit',
    merchant: 'Demo Payroll',
    location: 'Online',
    description: 'Scheduled vendor settlement credit',
  },
];

const parseTxnTime = (value?: string | null): number => {
  if (!value) return 0;
  const normalized = value.includes('T') ? value : value.replace(' ', 'T');
  const ts = Date.parse(normalized);
  return Number.isNaN(ts) ? 0 : ts;
};

const formatDateTime = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

const formatCurrencyText = (amount: number, currency: string): string =>
  currency === 'INR'
    ? `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : `${currency} ${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const parseSampleCsvTemplates = (csvText: string): SampleTxTemplate[] => {
  const lines = csvText.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length < 2) return FALLBACK_TEMPLATES;

  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const idx = (name: string) => headers.indexOf(name);
  const accIdx = idx('account_id');
  const amtIdx = idx('amount');
  const typeIdx = idx('transaction_type');
  const merchIdx = idx('merchant');
  const locIdx = idx('location');
  const descIdx = idx('description');
  const curIdx = idx('currency');

  const templates: SampleTxTemplate[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim());
    const amount = Number.parseFloat(cols[amtIdx] || '0');
    const txType = (cols[typeIdx] || 'debit').toLowerCase();
    if (!Number.isFinite(amount) || amount <= 0 || (txType !== 'debit' && txType !== 'credit')) continue;
    templates.push({
      account_id: cols[accIdx] || 'DEMO-ACC-002',
      amount,
      currency: (curIdx >= 0 && cols[curIdx]) || 'INR',
      transaction_type: txType,
      merchant: (merchIdx >= 0 && cols[merchIdx]) || 'Unknown',
      location: (locIdx >= 0 && cols[locIdx]) || 'Online',
      description: (descIdx >= 0 && cols[descIdx]) || 'Synthetic sample transaction',
    });
  }

  return templates.length > 0 ? templates : FALLBACK_TEMPLATES;
};

export const generateLiveMockTransaction = (
  templates: SampleTxTemplate[],
  sequence: number,
  existingStreamed: Transaction[],
): Transaction => {
  const pool = templates.length > 0 ? templates : FALLBACK_TEMPLATES;
  const base = pool[sequence % pool.length];
  const now = new Date();

  // Periodically inject realistic anomaly patterns so High/Medium/Low tiers are demonstrated naturally
  const patternSlot = sequence % 5;
  let amount = Number((base.amount * (0.85 + ((sequence * 17) % 35) / 100)).toFixed(2));
  let merchant = base.merchant;
  let location = base.location;
  let description = base.description;
  let accountId = base.account_id;
  let txDate = now;

  if (patternSlot === 0) {
    // High-value nocturnal anomaly -> triggers High Amount + Unusual Timing (+ potentially burst)
    amount = Number((62000 + ((sequence * 9137) % 75000)).toFixed(2));
    const nocturnal = new Date(now);
    nocturnal.setHours(2, 15 + (sequence % 40), (sequence * 13) % 59);
    txDate = nocturnal;
    accountId = 'DEMO-ACC-002';
    description = 'After-hours high-value wire transfer';
  } else if (patternSlot === 2 && existingStreamed.length > 0) {
    // Burst velocity on same account within a few minutes
    accountId = 'DEMO-ACC-002';
    amount = Number((51500 + ((sequence * 1231) % 28000)).toFixed(2));
    description = 'Rapid succession settlement spike';
  } else if (patternSlot === 4) {
    // Incomplete metadata + elevated amount
    merchant = 'Unknown';
    location = 'Unknown';
    description = 'NA';
    amount = Number((54000 + ((sequence * 2711) % 30000)).toFixed(2));
  }

  const txId = `TXN-LIVE-${String(1000 + sequence).padStart(4, '0')}`;
  const formattedDate = formatDateTime(txDate);

  return {
    id: txId,
    transaction_id: txId,
    account_id: accountId,
    transaction_date: formattedDate,
    amount,
    currency: base.currency || 'INR',
    transaction_type: base.transaction_type,
    merchant,
    location,
    channel: patternSlot === 0 ? 'wire' : 'online',
    transaction_status: 'successful',
    description,
    created_at: formatDateTime(now),
  };
};

export const evaluateTransactionWithConfig = (
  transaction: Transaction,
  allTransactions: Transaction[],
  config: WhatIfConfig,
): {
  risk_score: number;
  risk_category: 'Low' | 'Medium' | 'High';
  triggered_rules: TriggeredRule[];
  explanation: string;
  has_alert: boolean;
} => {
  const triggered: TriggeredRule[] = [];
  let totalScore = 0;

  const amount = Number(transaction.amount || 0);
  const currency = (transaction.currency || 'INR').trim().toUpperCase();
  const txTime = parseTxnTime(transaction.transaction_date);
  const txDay = (transaction.transaction_date || '').slice(0, 10);
  const accountId = transaction.account_id;
  const merchant = (transaction.merchant || '').trim();
  const desc = (transaction.description || '').trim();
  const location = (transaction.location || '').trim();

  // 1. High Transaction Amount (What-If threshold)
  if (currency === 'INR' && amount >= config.highAmountThreshold) {
    const formattedAmt = formatCurrencyText(amount, currency);
    const formattedThresh = formatCurrencyText(config.highAmountThreshold, currency);
    triggered.push({
      rule_id: 'RULE-HIGH-AMOUNT',
      rule_name: 'High Transaction Amount',
      description: `Transaction amount of ${formattedAmt} exceeds threshold of ${formattedThresh}.`,
      weight: 25,
      details: `High monetary exposure observed (Threshold: ${formattedThresh}). Requires review.`,
    });
    totalScore += 25;
  }

  // 2. Rapid Multi-Transaction Frequency (>= 3 txns in +/- 15 min)
  if (txTime && accountId) {
    const windowMs = 15 * 60 * 1000;
    const nearby = allTransactions.filter((other) => {
      if (other.account_id !== accountId) return false;
      const otherTime = parseTxnTime(other.transaction_date);
      return otherTime > 0 && Math.abs(otherTime - txTime) <= windowMs;
    });
    if (nearby.length >= 3) {
      triggered.push({
        rule_id: 'RULE-RAPID-SUCCESSION',
        rule_name: 'Rapid Multi-Transaction Frequency',
        description: `Observed ${nearby.length} transactions within a 15-minute temporal window for account ${accountId}.`,
        weight: 30,
        details: `Rapid velocity indicator triggered: ${nearby.length} transactions in rapid succession.`,
      });
      totalScore += 30;
    }
  }

  // 3. Repeated Identical Transactions (same account, amount, merchant within 24h)
  if (txTime && accountId && merchant) {
    const windowMs = 24 * 60 * 60 * 1000;
    const repeated = allTransactions.filter((other) => {
      if (other.transaction_id === transaction.transaction_id) return false;
      if (other.account_id !== accountId || other.merchant !== merchant) return false;
      if (Number(other.amount) !== amount) return false;
      if ((other.currency || 'INR').toUpperCase() !== currency) return false;
      const otherTime = parseTxnTime(other.transaction_date);
      return otherTime > 0 && otherTime <= txTime && txTime - otherTime <= windowMs;
    });
    if (repeated.length > 0) {
      triggered.push({
        rule_id: 'RULE-REPEATED-TXN',
        rule_name: 'Repeated Identical Transactions',
        description: `Identical amount (${formatCurrencyText(amount, currency)}) to merchant '${merchant}' repeated ${repeated.length + 1} times within 24 hours.`,
        weight: 20,
        details: 'Recurring transaction pattern identified with matching amounts and counterparties.',
      });
      totalScore += 20;
    }
  }

  // 4. Unusual Transaction Timing (23:00 - 05:00)
  if (txTime) {
    const hour = new Date(txTime).getHours();
    if (hour >= 23 || hour < 5) {
      triggered.push({
        rule_id: 'RULE-UNUSUAL-TIMING',
        rule_name: 'Unusual Transaction Timing',
        description: `Transaction executed during non-standard nocturnal hours (23:00 - 05:00).`,
        weight: 15,
        details: 'Timing deviation detected outside standard business and consumer banking windows.',
      });
      totalScore += 15;
    }
  }

  // 5. High Daily Transaction Velocity (> 4 ops on same date)
  if (txDay && accountId) {
    const dailyCount = allTransactions.filter(
      (other) => other.account_id === accountId && (other.transaction_date || '').slice(0, 10) === txDay,
    ).length;
    if (dailyCount > 4) {
      triggered.push({
        rule_id: 'RULE-FREQUENT-TRANSFERS',
        rule_name: 'High Daily Transaction Velocity',
        description: `Account ${accountId} executed ${dailyCount} transactions on ${txDay} (Threshold: 4).`,
        weight: 15,
        details: 'Elevated single-day operational frequency indicates burst velocity.',
      });
      totalScore += 15;
    }
  }

  // 6. Data Inconsistency & Incomplete Fields
  const defects: string[] = [];
  if (!merchant || ['unknown', 'n/a', 'none'].includes(merchant.toLowerCase())) {
    defects.push('missing counterparty/merchant');
  }
  if (!desc || desc.length < 3) {
    defects.push('uninformative description');
  }
  if (!location || location.toLowerCase() === 'unknown') {
    defects.push('unspecified geographic origin');
  }
  if (defects.length > 0) {
    triggered.push({
      rule_id: 'RULE-DATA-INCONSISTENCY',
      rule_name: 'Data Inconsistency & Incomplete Fields',
      description: `Transaction record contains data quality defects: ${defects.join(', ')}.`,
      weight: 10,
      details: 'Incomplete transaction metadata requires compliance clarification.',
    });
    totalScore += 10;
  }

  // 7. High-Risk Vendor / Beneficiary Watchlist
  const vendors = (config.watchlistVendors || DEFAULT_WHAT_IF_CONFIG.watchlistVendors || [])
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
  const beneficiaries = (config.watchlistBeneficiaries || [])
    .map((b) => b.trim().toLowerCase())
    .filter(Boolean);
  const merchantNorm = merchant.toLowerCase();
  const beneficiaryNorm = (transaction.beneficiary_id || '').trim().toLowerCase();
  const matchedVendor = vendors.find((v) => merchantNorm && (merchantNorm === v || merchantNorm.includes(v)));
  const matchedBeneficiary = beneficiaries.find((b) => beneficiaryNorm && beneficiaryNorm === b);

  if (matchedVendor || matchedBeneficiary) {
    triggered.push({
      rule_id: 'RULE-HIGH-RISK-VENDOR',
      rule_name: 'High-Risk Vendor / Beneficiary Watchlist',
      description: matchedVendor
        ? `Counterparty watchlist match: merchant '${merchant}' matched watchlist entry '${matchedVendor}'.`
        : `Counterparty watchlist match: beneficiary '${transaction.beneficiary_id}' matched watchlist ID.`,
      weight: 35,
      details: 'Watchlisted vendor or beneficiary requires Enhanced Due Diligence (EDD) review.',
    });
    totalScore += 35;
  }

  const finalScore = Math.min(totalScore, 100);
  const mediumCutoff = Math.max(10, Math.min(30, config.highRiskCutoff - 5));
  const category: 'Low' | 'Medium' | 'High' =
    finalScore >= config.highRiskCutoff
      ? 'High'
      : finalScore >= mediumCutoff
        ? 'Medium'
        : 'Low';

  const explanation = triggered.length
    ? `Potential Risk Indicator: Triggered ${triggered.length} rule(s) (${triggered.map((r) => r.rule_name).join(', ')}). Requires review.`
    : 'Transaction conforms to standard deterministic risk profile boundaries.';

  return {
    risk_score: finalScore,
    risk_category: category,
    triggered_rules: triggered,
    explanation,
    has_alert: finalScore >= config.alertScoreCutoff,
  };
};

export const simulateDashboardState = (
  allTransactions: Transaction[],
  existingAlerts: RiskAlert[],
  baseSummary: DashboardSummary | null,
  config: WhatIfConfig,
): SimulatedEvaluation => {
  const existingAlertByTx = new Map(existingAlerts.map((a) => [a.transaction_id, a]));
  const simulatedTxns: Transaction[] = [];
  const simulatedAlerts: RiskAlert[] = [];

  let lowCount = 0;
  let medCount = 0;
  let highCount = 0;
  let successfulCount = 0;
  let failedCount = 0;
  const volumeByCurrency: Record<string, number> = {};

  const dailyVol = new Map<string, { amount: number; count: number }>();
  const dailyActivity = new Map<string, { low: number; medium: number; high: number }>();
  const categoryVolume = new Map<string, { count: number; volume: number }>();
  const txTypeCounts = new Map<string, number>();
  const riskScoresByDate = new Map<string, { total: number; count: number }>();
  const alertsByDate = new Map<string, number>();

  const accountAll = new Map<string, Transaction[]>();
  const accountAmount = new Map<string, number>();
  const accountRiskCounts = new Map<string, { low: number; medium: number; high: number; unscored: number }>();
  const accountScoresByDate = new Map<string, { total: number; count: number }>();
  const accountFreqByDate = new Map<string, number>();

  for (const txn of allTransactions) {
    const evalRes = evaluateTransactionWithConfig(txn, allTransactions, config);
    const enriched: Transaction = {
      ...txn,
      risk_score: evalRes.risk_score,
      risk_category: evalRes.risk_category,
      risk_explanation: evalRes.explanation,
      risk_triggered_rules: evalRes.triggered_rules,
    };
    simulatedTxns.push(enriched);

    if (evalRes.risk_category === 'High') highCount++;
    else if (evalRes.risk_category === 'Medium') medCount++;
    else lowCount++;

    const currency = (txn.currency || 'INR').trim().toUpperCase();
    const amount = Number(txn.amount || 0);
    volumeByCurrency[currency] = (volumeByCurrency[currency] || 0) + amount;

    const status = (txn.transaction_status || '').trim().toLowerCase();
    if (['success', 'successful', 'completed', 'settled', 'processed'].includes(status)) successfulCount++;
    if (['failed', 'declined', 'rejected', 'error'].includes(status)) failedCount++;

    const dateStr = (txn.transaction_date || '').slice(0, 10);
    const accountId = txn.account_id || 'Unknown';
    const txType = (txn.transaction_type || 'Other').trim();
    const txTypeLabel = txType ? txType[0].toUpperCase() + txType.slice(1).toLowerCase() : 'Other';
    txTypeCounts.set(txTypeLabel, (txTypeCounts.get(txTypeLabel) || 0) + 1);

    if (!accountAll.has(accountId)) accountAll.set(accountId, []);
    accountAll.get(accountId)!.push(enriched);

    const amtKey = `${accountId}::${currency}`;
    accountAmount.set(amtKey, (accountAmount.get(amtKey) || 0) + amount);

    if (!accountRiskCounts.has(accountId)) {
      accountRiskCounts.set(accountId, { low: 0, medium: 0, high: 0, unscored: 0 });
    }
    accountRiskCounts.get(accountId)![evalRes.risk_category.toLowerCase() as 'low' | 'medium' | 'high'] += 1;

    if (dateStr) {
      if (currency === 'INR') {
        const dv = dailyVol.get(dateStr) || { amount: 0, count: 0 };
        dv.amount += amount;
        dv.count += 1;
        dailyVol.set(dateStr, dv);
      }

      const da = dailyActivity.get(dateStr) || { low: 0, medium: 0, high: 0 };
      da[evalRes.risk_category.toLowerCase() as 'low' | 'medium' | 'high'] += 1;
      dailyActivity.set(dateStr, da);

      const cv = categoryVolume.get(evalRes.risk_category) || { count: 0, volume: 0 };
      cv.count += 1;
      if (currency === 'INR') cv.volume += amount;
      categoryVolume.set(evalRes.risk_category, cv);

      const rsd = riskScoresByDate.get(dateStr) || { total: 0, count: 0 };
      rsd.total += evalRes.risk_score;
      rsd.count += 1;
      riskScoresByDate.set(dateStr, rsd);

      const asdKey = `${dateStr}::${accountId}`;
      const asd = accountScoresByDate.get(asdKey) || { total: 0, count: 0 };
      asd.total += evalRes.risk_score;
      asd.count += 1;
      accountScoresByDate.set(asdKey, asd);

      accountFreqByDate.set(asdKey, (accountFreqByDate.get(asdKey) || 0) + 1);
    }

    if (evalRes.has_alert) {
      const prior = existingAlertByTx.get(txn.transaction_id);
      if (dateStr) alertsByDate.set(dateStr, (alertsByDate.get(dateStr) || 0) + 1);
      simulatedAlerts.push({
        id: prior?.id || `SIM-${txn.transaction_id}`,
        alert_id: prior?.alert_id || `SIM-${txn.transaction_id}`,
        transaction_id: txn.transaction_id,
        account_id: accountId,
        amount,
        currency,
        transaction_date: txn.transaction_date,
        risk_score: evalRes.risk_score,
        risk_category: evalRes.risk_category,
        triggered_rules: evalRes.triggered_rules,
        explanation: evalRes.explanation,
        status: prior?.status || 'Pending Review',
        created_at: prior?.created_at || txn.created_at || txn.transaction_date,
        updated_at: txn.created_at || prior?.updated_at || txn.transaction_date,
      });
    }
  }

  const sortedDates = [...dailyVol.keys()].sort().slice(-14);
  const sortedRiskDates = [...riskScoresByDate.keys()].sort().slice(-14);
  const sortedAccounts = [...accountAll.keys()].sort();

  const accounts = sortedAccounts.map((accountId) => {
    const txList = accountAll.get(accountId)!;
    const dates = txList.map((t) => (t.transaction_date || '').slice(0, 10)).filter(Boolean).sort();
    const first = dates[0] || null;
    const last = dates[dates.length - 1] || null;
    const hasSufficientHistory =
      Boolean(first && last) &&
      (Date.parse(last!) - Date.parse(first!)) / (1000 * 60 * 60 * 24) >= 14;
    return {
      account_id: accountId,
      transaction_count: txList.length,
      first_transaction_date: first,
      last_transaction_date: last,
      has_sufficient_history: hasSufficientHistory,
    };
  });

  const summary: DashboardSummary = {
    total_transactions: simulatedTxns.length,
    analyzed_transactions: simulatedTxns.length,
    successful_transactions: successfulCount,
    failed_transactions: failedCount,
    flagged_transactions: simulatedAlerts.length,
    low_risk_count: lowCount,
    medium_risk_count: medCount,
    high_risk_count: highCount,
    total_investigations: baseSummary?.total_investigations ?? 0,
    active_investigations: baseSummary?.active_investigations ?? 0,
    resolved_investigations: baseSummary?.resolved_investigations ?? 0,
    uploaded_documents: baseSummary?.uploaded_documents ?? 0,
    indexed_documents: baseSummary?.indexed_documents ?? 0,
    total_volume: volumeByCurrency.INR || 0,
    total_volume_by_currency: volumeByCurrency,
    duplicate_records: baseSummary?.duplicate_records ?? 0,
    invalid_records: baseSummary?.invalid_records ?? 0,
    total_risk_alerts: simulatedAlerts.length,
  };

  const charts: DashboardCharts = {
    risk_distribution: [
      { name: 'Low', value: lowCount, color: '#10B981' },
      { name: 'Medium', value: medCount, color: '#F59E0B' },
      { name: 'High', value: highCount, color: '#F43F5E' },
    ],
    daily_volume: sortedDates.map((d) => ({
      date: d.slice(5),
      amount: Math.round((dailyVol.get(d)?.amount || 0) * 100) / 100,
      count: dailyVol.get(d)?.count || 0,
    })),
    activity_timeline: sortedDates.map((d) => ({
      date: d.slice(5),
      low: dailyActivity.get(d)?.low || 0,
      medium: dailyActivity.get(d)?.medium || 0,
      high: dailyActivity.get(d)?.high || 0,
    })),
    category_comparison: (['Low', 'Medium', 'High'] as const).map((cat) => ({
      category: cat,
      count: categoryVolume.get(cat)?.count || 0,
      volume: Math.round((categoryVolume.get(cat)?.volume || 0) * 100) / 100,
    })),
    risk_score_trend: sortedRiskDates.map((d) => {
      const rsd = riskScoresByDate.get(d)!;
      return {
        date: d,
        average_score: Math.round((rsd.total / rsd.count) * 10) / 10,
        alert_count: alertsByDate.get(d) || 0,
      };
    }),
    transaction_type_distribution: [...txTypeCounts.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([type, count]) => ({ type, count })),
    accounts,
    account_transaction_volume: sortedAccounts.map((account_id) => ({
      account_id,
      count: accountAll.get(account_id)!.length,
    })),
    account_amount_comparison: [...accountAmount.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, total]) => {
        const [account_id, currency] = key.split('::');
        return { account_id, currency, total_amount: Math.round(total * 100) / 100 };
      }),
    account_risk_distribution: sortedAccounts.map((account_id) => ({
      account_id,
      ...(accountRiskCounts.get(account_id) || { low: 0, medium: 0, high: 0, unscored: 0 }),
    })),
    account_risk_score_trends: [...accountScoresByDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, val]) => {
        const [date, account_id] = key.split('::');
        return {
          date,
          account_id,
          average_score: Math.round((val.total / val.count) * 10) / 10,
          transaction_count: val.count,
        };
      }),
    account_transaction_frequency: [...accountFreqByDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, count]) => {
        const [date, account_id] = key.split('::');
        return { date, account_id, count };
      }),
  };

  return {
    transactions: simulatedTxns,
    alerts: simulatedAlerts,
    summary,
    charts,
  };
};
