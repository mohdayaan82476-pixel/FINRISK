import api from './api';
import { DashboardSummary, DashboardCharts, DemoLoadResponse } from '../types';

export const dashboardService = {
  getSummary: async (): Promise<DashboardSummary> => {
    const response = await api.get<DashboardSummary>('/dashboard/summary');
    return response.data;
  },

  getCharts: async (filters?: { start_date?: string; end_date?: string }): Promise<DashboardCharts> => {
    const response = await api.get<DashboardCharts>('/dashboard/charts', { params: filters });
    return response.data;
  },

  loadDemoData: async (): Promise<DemoLoadResponse> => {
    const response = await api.post<DemoLoadResponse>('/dashboard/load-demo');
    return response.data;
  },
};
