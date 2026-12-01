import axios, { AxiosError, type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';
import type { ApiError } from '../types/api';
import { ApiRequestError, type AcneApi } from './types';
import {
  normalizeAnalyzeResponse,
  normalizeDetectResponse,
  normalizeSaveScanResponse,
  normalizeScanDetail,
  normalizeScanListResponse,
  normalizeTrendResponse,
  normalizeUserStats,
} from '../../lib/scanNormalize';
import { removeLocalScanPhoto } from '../../lib/localScanPhotos';

type AuthConfig = InternalAxiosRequestConfig & { skipAuth?: boolean };

export interface ApiClientOptions {
  baseURL: string;
  getToken: () => Promise<string | null> | string | null;
}

function toRequestError(err: unknown): ApiRequestError {
  if (err instanceof AxiosError) {
    const body = err.response?.data as ApiError | undefined;
    if (body?.error) {
      return new ApiRequestError(body.error.code, body.error.message, err.response?.status, body.error.details);
    }
    if (!err.response) return new ApiRequestError('NETWORK_ERROR', 'Tidak dapat terhubung ke server.', 0);
    return new ApiRequestError('INTERNAL_ERROR', 'Terjadi kesalahan pada server.', err.response.status);
  }
  return new ApiRequestError('INTERNAL_ERROR', 'Terjadi kesalahan tak terduga.');
}

export function createApiClient({ baseURL, getToken }: ApiClientOptions): AcneApi {
  const http: AxiosInstance = axios.create({ baseURL, timeout: 60_000 });

  http.interceptors.request.use(async (config: AuthConfig) => {
    if (config.skipAuth) return config;
    const token = await getToken();
    if (token) config.headers.set('Authorization', `Bearer ${token}`);
    return config;
  });

  async function call<T>(fn: () => Promise<{ data: T }>): Promise<T> {
    try {
      return (await fn()).data;
    } catch (err) {
      throw toRequestError(err);
    }
  }

  return {
    async detect(image, opts = {}) {
      const form = new FormData();
      form.append('image', image);
      form.append('source', opts.source ?? 'web');
      form.append('input_method', opts.input_method ?? 'upload');
      form.append('mode', opts.mode ?? 'capture');
      const skipAuth = opts.skipAuth ?? opts.mode === 'preview';
      const raw = await call(() =>
        http.post('/detect', form, { signal: opts.signal, skipAuth } as AuthConfig),
      );
      return normalizeDetectResponse(raw);
    },
    async analyze(image, opts = {}) {
      const form = new FormData();
      form.append('image', image);
      form.append('source', opts.source ?? 'web');
      form.append('input_method', opts.input_method ?? 'upload');
      form.append('include_gradcam', String(opts.include_gradcam ?? false));
      const raw = await call(() => http.post('/analyze', form, { signal: opts.signal }));
      return normalizeAnalyzeResponse(raw);
    },
    async getGradcam(analysisId) {
      const res = await call<{ gradcam_png_base64: string }>(() => http.get(`/analyze/${analysisId}/gradcam`));
      return res.gradcam_png_base64;
    },

    async saveScan(analysisId) {
      const raw = await call(() => http.post('/scans', { analysis_id: analysisId }));
      return normalizeSaveScanResponse(raw);
    },
    async listScans(page = 1, pageSize = 10) {
      const raw = await call(() => http.get('/scans', { params: { page, page_size: pageSize } }));
      return normalizeScanListResponse(raw);
    },
    async getScan(id) {
      const raw = await call(() => http.get(`/scans/${id}`));
      return normalizeScanDetail(raw);
    },
    async deleteScan(id) {
      await call(() => http.delete(`/scans/${id}`));
      removeLocalScanPhoto(id);
    },
    async scanTrend(limit = 20) {
      const raw = await call(() => http.get('/scans/trend', { params: { limit } }));
      return normalizeTrendResponse(raw);
    },

    recommend: (analysisId) => call(() => http.post('/chat/recommendation', { analysis_id: analysisId })),
    listConversations: (page = 1) => call(() => http.get('/chat/conversations', { params: { page } })),
    createConversation: (scanId, title) => call(() => http.post('/chat/conversations', { scan_id: scanId, title })),
    getMessages: (id) => call(() => http.get(`/chat/conversations/${id}/messages`)),
    sendMessage: (id, content) => call(() => http.post(`/chat/conversations/${id}/messages`, { content })),
    async deleteConversation(id) { await call(() => http.delete(`/chat/conversations/${id}`)); },

    getMe: () => call(() => http.get('/me')),
    updateMe: (patch) => call(() => http.patch('/me', patch)),
    async getMyStats() {
      const raw = await call(() => http.get('/me/stats'));
      return normalizeUserStats(raw);
    },

    adminUsage: (r) => call(() => http.get('/admin/stats/usage', { params: r })),
    adminModel: (r) => call(() => http.get('/admin/stats/model', { params: r })),
    adminUsers: (p) => call(() => http.get('/admin/users', { params: p })),
    adminUpdateUser: (id, patch) => call(() => http.patch(`/admin/users/${id}`, patch)),
    adminAudit: (page = 1) => call(() => http.get('/admin/audit-logs', { params: { page } })),
  };
}
