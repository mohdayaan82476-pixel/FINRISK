import { TriggeredRule } from '../types';

export interface RiskReasonTag {
  id: string;
  label: string;
  tone: 'danger' | 'warning' | 'neutral';
  title: string;
}

const RULE_TAG_MAP: Record<string, { label: string; tone: RiskReasonTag['tone'] }> = {
  'RULE-HIGH-AMOUNT': { label: 'Amount Anomaly', tone: 'danger' },
  'RULE-RAPID-SUCCESSION': { label: 'Velocity Spike', tone: 'danger' },
  'RULE-FREQUENT-TRANSFERS': { label: 'Daily Velocity', tone: 'warning' },
  'RULE-UNUSUAL-TIMING': { label: 'Off-Hours', tone: 'warning' },
  'RULE-REPEATED-TXN': { label: 'Repeated Txn', tone: 'warning' },
  'RULE-DATA-INCONSISTENCY': { label: 'Incomplete Data', tone: 'neutral' },
  'RULE-HIGH-RISK-VENDOR': { label: 'High-Risk Vendor', tone: 'danger' },
};

const EXPLANATION_PATTERNS: Array<{ match: RegExp; id: string; label: string; tone: RiskReasonTag['tone'] }> = [
  { match: /high transaction amount/i, id: 'RULE-HIGH-AMOUNT', label: 'Amount Anomaly', tone: 'danger' },
  { match: /rapid multi-transaction/i, id: 'RULE-RAPID-SUCCESSION', label: 'Velocity Spike', tone: 'danger' },
  { match: /high daily transaction velocity/i, id: 'RULE-FREQUENT-TRANSFERS', label: 'Daily Velocity', tone: 'warning' },
  { match: /unusual transaction timing/i, id: 'RULE-UNUSUAL-TIMING', label: 'Off-Hours', tone: 'warning' },
  { match: /repeated identical transactions/i, id: 'RULE-REPEATED-TXN', label: 'Repeated Txn', tone: 'warning' },
  { match: /data inconsistency/i, id: 'RULE-DATA-INCONSISTENCY', label: 'Incomplete Data', tone: 'neutral' },
  { match: /high[- ]risk (vendor|merchant)/i, id: 'RULE-HIGH-RISK-VENDOR', label: 'High-Risk Vendor', tone: 'danger' },
];

const mapRuleToTag = (rule: TriggeredRule): RiskReasonTag => {
  const mapped = RULE_TAG_MAP[rule.rule_id];
  if (mapped) {
    return {
      id: rule.rule_id,
      label: mapped.label,
      tone: mapped.tone,
      title: `${rule.rule_name} (+${rule.weight} pts): ${rule.description}`,
    };
  }

  const normalizedName = (rule.rule_name || rule.rule_id || '').toLowerCase();
  if (normalizedName.includes('vendor') || normalizedName.includes('merchant')) {
    return {
      id: rule.rule_id,
      label: 'High-Risk Vendor',
      tone: 'danger',
      title: `${rule.rule_name} (+${rule.weight} pts): ${rule.description}`,
    };
  }

  return {
    id: rule.rule_id,
    label: rule.rule_name || rule.rule_id,
    tone: rule.weight >= 25 ? 'danger' : 'warning',
    title: `${rule.rule_name} (+${rule.weight} pts): ${rule.description}`,
  };
};

export const getRiskReasonTags = (
  triggeredRules?: TriggeredRule[] | null,
  explanation?: string | null,
): RiskReasonTag[] => {
  if (triggeredRules && triggeredRules.length > 0) {
    const seen = new Set<string>();
    const tags: RiskReasonTag[] = [];
    for (const rule of triggeredRules) {
      const tag = mapRuleToTag(rule);
      if (!seen.has(tag.label)) {
        seen.add(tag.label);
        tags.push(tag);
      }
    }
    return tags;
  }

  if (explanation) {
    const tags: RiskReasonTag[] = [];
    for (const pattern of EXPLANATION_PATTERNS) {
      if (pattern.match.test(explanation)) {
        tags.push({
          id: pattern.id,
          label: pattern.label,
          tone: pattern.tone,
          title: explanation,
        });
      }
    }
    return tags;
  }

  return [];
};

export const reasonTagClasses = (tone: RiskReasonTag['tone']): string => {
  switch (tone) {
    case 'danger':
      return 'border-rose-200 bg-rose-50/80 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300';
    case 'warning':
      return 'border-amber-200 bg-amber-50/80 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300';
    default:
      return 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300';
  }
};
