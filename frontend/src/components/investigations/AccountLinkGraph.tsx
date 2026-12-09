import React, { useMemo, useState } from 'react';
import { GitFork, MapPin, ShieldAlert, Store, UserCheck } from 'lucide-react';
import { RiskAlert, Transaction } from '../../types';

interface AccountLinkGraphProps {
  accountId: string;
  transactions: Transaction[];
  alerts?: RiskAlert[];
}

type EntityKind = 'account' | 'merchant' | 'beneficiary' | 'location';
type GraphFilter = 'all' | 'high_risk' | 'repeated';

interface GraphNode {
  id: string;
  kind: EntityKind;
  label: string;
  txCount: number;
  peakScore: number;
  isHighRisk: boolean;
  isRepeatedCluster: boolean;
  isShared?: boolean;
  volumeByCurrency: Record<string, number>;
  transactions: Transaction[];
  x: number;
  y: number;
}

interface GraphEdge {
  id: string;
  from: string;
  to: string;
  count: number;
  isHighRisk: boolean;
  isRepeated: boolean;
}

const formatCurrencySummary = (volumes: Record<string, number>): string =>
  Object.entries(volumes)
    .map(([cur, amt]) => `${cur} ${amt.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`)
    .join(' · ') || 'INR 0';

export const AccountLinkGraph: React.FC<AccountLinkGraphProps> = ({
  accountId,
  transactions,
  alerts = [],
}) => {
  const [filter, setFilter] = useState<GraphFilter>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<string>(`account:${accountId}`);

  const { nodes, edges } = useMemo(() => {
    const alertByTx = new Map(alerts.map((a) => [a.transaction_id, a]));
    const nodeMap = new Map<string, Omit<GraphNode, 'x' | 'y'>>();
    const edgeMap = new Map<string, GraphEdge>();

    const ensureNode = (id: string, kind: EntityKind, label: string) => {
      if (!nodeMap.has(id)) {
        nodeMap.set(id, {
          id,
          kind,
          label,
          txCount: 0,
          peakScore: 0,
          isHighRisk: false,
          isRepeatedCluster: false,
          volumeByCurrency: {},
          transactions: [],
        });
      }
      return nodeMap.get(id)!;
    };

    const addTxToNode = (node: Omit<GraphNode, 'x' | 'y'>, txn: Transaction, score: number, highRisk: boolean) => {
      node.txCount += 1;
      node.peakScore = Math.max(node.peakScore, score);
      if (highRisk) node.isHighRisk = true;
      const cur = (txn.currency || 'INR').toUpperCase();
      node.volumeByCurrency[cur] = (node.volumeByCurrency[cur] || 0) + Number(txn.amount || 0);
      node.transactions.push(txn);
    };

    const addEdge = (from: string, to: string, highRisk: boolean) => {
      const id = `${from}->${to}`;
      const existing = edgeMap.get(id);
      if (existing) {
        existing.count += 1;
        if (highRisk) existing.isHighRisk = true;
        if (existing.count >= 2) existing.isRepeated = true;
      } else {
        edgeMap.set(id, { id, from, to, count: 1, isHighRisk: highRisk, isRepeated: false });
      }
    };

    const accountNode = ensureNode(`account:${accountId}`, 'account', accountId);
    const beneficiaryMerchants = new Map<string, Set<string>>();

    for (const txn of transactions) {
      const linkedAlert = alertByTx.get(txn.transaction_id);
      const score = Number(txn.risk_score ?? linkedAlert?.risk_score ?? 0);
      const isHigh = txn.risk_category === 'High' || linkedAlert?.risk_category === 'High' || score >= 60;

      addTxToNode(accountNode, txn, score, isHigh);

      const merchantLabel = (txn.merchant || 'Unknown').trim() || 'Unknown';
      const merchantId = `merchant:${merchantLabel}`;
      const merchantNode = ensureNode(merchantId, 'merchant', merchantLabel);
      addTxToNode(merchantNode, txn, score, isHigh);
      addEdge(accountNode.id, merchantId, isHigh);

      const beneficiaryLabel = (txn.beneficiary_id || '').trim();
      if (beneficiaryLabel) {
        const benId = `beneficiary:${beneficiaryLabel}`;
        const benNode = ensureNode(benId, 'beneficiary', beneficiaryLabel);
        addTxToNode(benNode, txn, score, isHigh);
        addEdge(merchantId, benId, isHigh);
        if (!beneficiaryMerchants.has(benId)) beneficiaryMerchants.set(benId, new Set());
        beneficiaryMerchants.get(benId)!.add(merchantLabel);
      }

      const locationLabel = (txn.location || 'Online').trim() || 'Online';
      const locId = `location:${locationLabel}`;
      const locNode = ensureNode(locId, 'location', locationLabel);
      addTxToNode(locNode, txn, score, isHigh);
      addEdge(merchantId, locId, isHigh);
    }

    for (const node of nodeMap.values()) {
      if (node.kind !== 'account' && node.txCount >= 2) {
        node.isRepeatedCluster = true;
      }
      if (node.kind === 'beneficiary' && (beneficiaryMerchants.get(node.id)?.size || 0) >= 2) {
        node.isShared = true;
      }
    }

    const filterMatches = (n: Omit<GraphNode, 'x' | 'y'>) => {
      if (n.kind === 'account') return true;
      if (filter === 'high_risk') return n.isHighRisk;
      if (filter === 'repeated') return n.isRepeatedCluster || Boolean(n.isShared);
      return true;
    };

    const merchants = [...nodeMap.values()].filter((n) => n.kind === 'merchant' && filterMatches(n)).slice(0, 8);
    const beneficiaries = [...nodeMap.values()].filter((n) => n.kind === 'beneficiary' && filterMatches(n)).slice(0, 6);
    const locations = [...nodeMap.values()].filter((n) => n.kind === 'location' && filterMatches(n)).slice(0, 6);

    const width = 760;
    const height = Math.max(320, Math.max(merchants.length, beneficiaries.length + locations.length, 3) * 56 + 40);

    const positionedNodes: GraphNode[] = [];
    positionedNodes.push({ ...accountNode, x: 110, y: height / 2 });

    const placeColumn = (list: Omit<GraphNode, 'x' | 'y'>[], x: number, yStart = 42, yEnd = height - 42) => {
      const step = list.length > 1 ? (yEnd - yStart) / (list.length - 1) : 0;
      list.forEach((item, index) => {
        const y = list.length === 1 ? (yStart + yEnd) / 2 : yStart + step * index;
        positionedNodes.push({ ...item, x, y });
      });
    };

    placeColumn(merchants, 360);
    const rightColumn = [...beneficiaries, ...locations];
    placeColumn(rightColumn, 630);

    const visibleIds = new Set(positionedNodes.map((n) => n.id));
    const visibleEdges = [...edgeMap.values()].filter((e) => visibleIds.has(e.from) && visibleIds.has(e.to));

    return {
      nodes: positionedNodes,
      edges: visibleEdges,
      svgWidth: width,
      svgHeight: height,
    };
  }, [accountId, transactions, alerts, filter]);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = nodeById.get(selectedNodeId) || nodes[0] || null;
  const svgHeight = Math.max(320, ...nodes.map((n) => n.y + 44));

  const nodeStroke = (node: GraphNode): string => {
    if (node.id === selectedNode?.id) return '#3B82F6';
    if (node.isHighRisk) return '#F43F5E';
    if (node.isRepeatedCluster || node.isShared) return '#F59E0B';
    if (node.kind === 'account') return '#3B82F6';
    return '#334155';
  };

  const nodeFill = (node: GraphNode): string => {
    if (node.kind === 'account') return 'rgba(59, 130, 246, 0.16)';
    if (node.isHighRisk) return 'rgba(244, 63, 94, 0.14)';
    if (node.isRepeatedCluster || node.isShared) return 'rgba(245, 158, 11, 0.14)';
    return 'rgba(15, 23, 42, 0.72)';
  };

  if (transactions.length === 0) {
    return null;
  }

  return (
    <section className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
      <div className="flex flex-col gap-3 border-b border-fintech-border pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-fintech-border bg-fintech-bg text-fintech-accent">
            <GitFork className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-fintech-text">
              Account &amp; Counterparty Link Graph
            </h3>
            <p className="mt-0.5 text-[11px] text-fintech-muted">
              Maps <span className="font-mono text-fintech-text">{accountId}</span> across merchants, beneficiaries, and locations. Click any node to inspect cluster activity.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {([
            ['all', 'All Entities'],
            ['high_risk', 'High-Risk Only'],
            ['repeated', 'Repeated Clusters'],
          ] as Array<[GraphFilter, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`rounded-lg border px-2.5 py-1 text-[10px] font-semibold transition-colors ${
                filter === id
                  ? 'border-fintech-accent bg-fintech-accent/15 text-fintech-accent'
                  : 'border-fintech-border bg-fintech-bg text-fintech-muted hover:text-fintech-text'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 grid gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(240px,0.85fr)]">
        <div className="overflow-x-auto rounded-xl border border-fintech-border bg-fintech-bg p-2">
          <svg
            viewBox={`0 0 760 ${svgHeight}`}
            className="h-auto min-w-[620px] w-full select-none"
            role="img"
            aria-label={`Counterparty link graph for ${accountId}`}
          >
            {/* Column Headers */}
            <text x="110" y="18" textAnchor="middle" fill="#94A3B8" fontSize="10" fontWeight="600">
              SOURCE ACCOUNT
            </text>
            <text x="360" y="18" textAnchor="middle" fill="#94A3B8" fontSize="10" fontWeight="600">
              MERCHANTS
            </text>
            <text x="630" y="18" textAnchor="middle" fill="#94A3B8" fontSize="10" fontWeight="600">
              BENEFICIARIES &amp; LOCATIONS
            </text>

            {/* Edges */}
            {edges.map((edge) => {
              const fromNode = nodeById.get(edge.from);
              const toNode = nodeById.get(edge.to);
              if (!fromNode || !toNode) return null;
              const stroke = edge.isHighRisk
                ? '#F43F5E'
                : edge.isRepeated
                  ? '#F59E0B'
                  : '#334155';
              const midX = (fromNode.x + toNode.x) / 2;
              return (
                <g key={edge.id}>
                  <path
                    d={`M ${fromNode.x + 68} ${fromNode.y} C ${midX} ${fromNode.y}, ${midX} ${toNode.y}, ${toNode.x - 68} ${toNode.y}`}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={Math.min(4, 1.3 + edge.count * 0.65)}
                    strokeOpacity={edge.isHighRisk || edge.isRepeated ? 0.85 : 0.55}
                    strokeDasharray={edge.isRepeated ? undefined : '4 3'}
                  />
                  {edge.count >= 2 && (
                    <g transform={`translate(${midX}, ${(fromNode.y + toNode.y) / 2})`}>
                      <rect x="-13" y="-9" width="26" height="16" rx="6" fill="#090D16" stroke={stroke} strokeWidth="1" />
                      <text y="2.5" textAnchor="middle" fill="#F8FAFC" fontSize="9" fontFamily="JetBrains Mono, monospace">
                        {edge.count}x
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Nodes */}
            {nodes.map((node) => {
              const label = node.label.length > 18 ? `${node.label.slice(0, 17)}…` : node.label;
              const badgeText =
                node.kind === 'account'
                  ? `${node.txCount} txns`
                  : node.isHighRisk
                    ? `HIGH · ${node.peakScore}`
                    : node.isRepeatedCluster
                      ? `${node.txCount}x cluster`
                      : `${node.txCount} txn`;
              return (
                <g
                  key={node.id}
                  transform={`translate(${node.x}, ${node.y})`}
                  onClick={() => setSelectedNodeId(node.id)}
                  className="cursor-pointer"
                >
                  <rect
                    x="-70"
                    y="-20"
                    width="140"
                    height="40"
                    rx="10"
                    fill={nodeFill(node)}
                    stroke={nodeStroke(node)}
                    strokeWidth={node.id === selectedNode?.id ? 2 : 1.2}
                  />
                  <text
                    y="-3"
                    textAnchor="middle"
                    fill="#F8FAFC"
                    fontSize="10.5"
                    fontWeight="600"
                    fontFamily={node.kind === 'account' || node.kind === 'beneficiary' ? 'JetBrains Mono, monospace' : 'Plus Jakarta Sans, sans-serif'}
                  >
                    {label}
                  </text>
                  <text
                    y="12"
                    textAnchor="middle"
                    fill={node.isHighRisk ? '#FDA4AF' : node.isRepeatedCluster ? '#FCD34D' : '#94A3B8'}
                    fontSize="9"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {badgeText}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Selected Node Details */}
        <div className="flex flex-col justify-between rounded-xl border border-fintech-border bg-fintech-bg p-3.5">
          {selectedNode ? (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  {selectedNode.kind === 'merchant' ? (
                    <Store className="h-4 w-4 text-fintech-accent" />
                  ) : selectedNode.kind === 'beneficiary' ? (
                    <UserCheck className="h-4 w-4 text-fintech-accent" />
                  ) : selectedNode.kind === 'location' ? (
                    <MapPin className="h-4 w-4 text-fintech-accent" />
                  ) : (
                    <ShieldAlert className="h-4 w-4 text-fintech-accent" />
                  )}
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-fintech-muted">
                    {selectedNode.kind}
                  </span>
                </div>
                <div className="flex gap-1">
                  {selectedNode.isHighRisk && (
                    <span className="rounded border border-rose-500/35 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-rose-400">
                      High Risk
                    </span>
                  )}
                  {(selectedNode.isRepeatedCluster || selectedNode.isShared) && (
                    <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                      {selectedNode.isShared ? 'Shared Beneficiary' : 'Repeated Cluster'}
                    </span>
                  )}
                </div>
              </div>

              <p className="break-all font-mono text-sm font-bold text-fintech-text">
                {selectedNode.label}
              </p>

              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-lg border border-fintech-border bg-fintech-card p-2">
                  <span className="text-[10px] text-fintech-muted">Transfers</span>
                  <p className="font-mono font-bold text-fintech-text">{selectedNode.txCount}</p>
                </div>
                <div className="rounded-lg border border-fintech-border bg-fintech-card p-2">
                  <span className="text-[10px] text-fintech-muted">Peak Score</span>
                  <p className="font-mono font-bold text-fintech-text">{selectedNode.peakScore}/100</p>
                </div>
                <div className="col-span-2 rounded-lg border border-fintech-border bg-fintech-card p-2">
                  <span className="text-[10px] text-fintech-muted">Linked Volume</span>
                  <p className="mt-0.5 font-mono text-xs font-bold text-fintech-text">
                    {formatCurrencySummary(selectedNode.volumeByCurrency)}
                  </p>
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-fintech-muted">
                  Recent Linked Transactions
                </p>
                <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                  {selectedNode.transactions.slice(0, 6).map((txn) => (
                    <div
                      key={txn.transaction_id}
                      className="flex items-center justify-between gap-2 rounded-md border border-fintech-border bg-fintech-card px-2 py-1.5 text-[10px]"
                    >
                      <span className="font-mono font-semibold text-fintech-text">{txn.transaction_id}</span>
                      <span className="font-mono text-fintech-muted">
                        {(txn.currency || 'INR').toUpperCase()} {Number(txn.amount).toLocaleString('en-IN')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-fintech-muted">No matching entities for this filter.</p>
          )}

          <div className="mt-3 flex flex-wrap gap-3 border-t border-fintech-border pt-2.5 text-[10px] text-fintech-muted">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-rose-500" /> High-Risk
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-amber-500" /> Repeated Cluster
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-blue-500" /> Source Account
            </span>
          </div>
        </div>
      </div>
    </section>
  );
};
