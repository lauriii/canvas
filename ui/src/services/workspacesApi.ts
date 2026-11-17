// Need to use the React-specific entry point to import createApi
import { createApi } from '@reduxjs/toolkit/query/react';

import { baseQuery } from '@/services/baseQuery';

import type { Workspace } from '@/types/Workspaces';

export interface WorkspacesListResponse {
  data: Workspace[];
  activeWorkspaceId: string | null;
  // Whether the current user may create a workspace.
  canCreate: boolean;
}

export interface CreateWorkspaceArg {
  label: string;
}

export const workspacesApi = createApi({
  reducerPath: 'workspacesApi',
  baseQuery,
  tagTypes: ['Workspaces'],
  endpoints: (builder) => ({
    getWorkspaces: builder.query<WorkspacesListResponse, void>({
      query: () => '/canvas/api/v0/workspaces',
      providesTags: ['Workspaces'],
    }),
    createWorkspace: builder.mutation<Workspace, CreateWorkspaceArg>({
      query: (body) => ({
        url: '/canvas/api/v0/workspaces',
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Workspaces'],
    }),
    activateWorkspace: builder.mutation<Workspace, string>({
      query: (id) => ({
        url: `/canvas/api/v0/workspaces/${id}/activate`,
        method: 'POST',
        body: {},
      }),
      invalidatesTags: ['Workspaces'],
    }),
    deleteWorkspace: builder.mutation<void, string>({
      query: (id) => ({
        url: `/canvas/api/v0/workspaces/${id}`,
        method: 'DELETE',
      }),
      invalidatesTags: ['Workspaces'],
    }),
  }),
});

export const {
  useGetWorkspacesQuery,
  useCreateWorkspaceMutation,
  useActivateWorkspaceMutation,
  useDeleteWorkspaceMutation,
} = workspacesApi;
