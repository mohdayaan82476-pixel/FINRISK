import api from './api';
import { RiskAlert, RiskRule } from '../types';

export const riskService = {
  analyzeRisk: async (): Promise<{ total_analyzed: number; new_alerts: number; message: string }> => {
    const response = await api.post('/risk/analyze');
    return response.data;
  },

  getAlerts: async (params?: {
    status?: string;
    risk_category?: string;
    search?: string;
    sort_by?: 'risk_score' | 'created_at';
    limit?: number;
    skip?: number;
  }): Promise<{ alerts: RiskAlert[]; total: number }> => {
    const response = await api.get('/risk/alerts', { params });
    return response.data;
  },

  getAlertById: async (alertId: string): Promise<RiskAlert> => {
    const response = await api.get(`/risk/alerts/${alertId}`);
    return response.data;
  },

  updateAlertStatus: async (alertId: string, status: string): Promise<RiskAlert> => {
    const response = await api.patch(`/risk/alerts/${alertId}`, { status });
    return response.data;
  },

  getRules: async (): Promise<RiskRule[]> => {
    const response = await api.get('/risk/rules');
    return response.data;
  },

  updateRule: async (ruleId: string, data: Partial<RiskRule>): Promise<RiskRule> => {
    const response = await api.put(`/risk/rules/${ruleId}`, data);
    return response.data;
  },
};
