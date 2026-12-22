/**
 * API Client - HTTP client for backend API calls
 *
 * Provides typed methods for making API requests.
 * All requests go through the backend server, never straight to the store.
 *
 * @packageDocumentation
 */

import type { FieldValue, JsonValue } from '@almadar/core';

const API_BASE_URL = (typeof process !== 'undefined' && process.env?.VITE_API_URL)
  ? process.env.VITE_API_URL
  : '/api';

/**
 * API Error class for handling HTTP errors
 */
export class ApiError extends Error {
  constructor(
    public status: number,
    public statusText: string,
    message?: string
  ) {
    super(message || `API Error: ${status} ${statusText}`);
    this.name = 'ApiError';
  }
}

/**
 * Handle response and parse JSON
 */
async function handleResponse(response: Response): Promise<JsonValue | undefined> {
  if (!response.ok) {
    let message: string | undefined;
    try {
      const errorData = await response.json();
      message = errorData.message || errorData.error;
    } catch {
      // Ignore JSON parse errors
    }
    throw new ApiError(response.status, response.statusText, message);
  }

  // Handle empty responses (e.g., 204 No Content)
  const text = await response.text();
  if (!text) {
    return undefined;
  }

  const body: JsonValue = JSON.parse(text);
  return body;
}

/**
 * Get default headers for requests
 */
function getHeaders(): HeadersInit {
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
  };

  // Add auth token if available (from localStorage or session)
  const token = typeof localStorage !== 'undefined'
    ? localStorage.getItem('authToken')
    : null;
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  return headers;
}

/**
 * API client with typed methods
 */
export const apiClient = {
  /**
   * GET request
   */
  async get(endpoint: string): Promise<JsonValue | undefined> {
    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      method: 'GET',
      headers: getHeaders(),
    });
    return handleResponse(response);
  },

  /**
   * POST request
   */
  async post(endpoint: string, data?: Record<string, FieldValue>): Promise<JsonValue | undefined> {
    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      method: 'POST',
      headers: getHeaders(),
      body: data ? JSON.stringify(data) : undefined,
    });
    return handleResponse(response);
  },

  /**
   * PUT request
   */
  async put(endpoint: string, data?: Record<string, FieldValue>): Promise<JsonValue | undefined> {
    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      method: 'PUT',
      headers: getHeaders(),
      body: data ? JSON.stringify(data) : undefined,
    });
    return handleResponse(response);
  },

  /**
   * PATCH request
   */
  async patch(endpoint: string, data?: Record<string, FieldValue>): Promise<JsonValue | undefined> {
    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: data ? JSON.stringify(data) : undefined,
    });
    return handleResponse(response);
  },

  /**
   * DELETE request
   */
  async delete(endpoint: string): Promise<JsonValue | undefined> {
    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      method: 'DELETE',
      headers: getHeaders(),
    });
    return handleResponse(response);
  },
};

export default apiClient;
