// Need to use the React-specific entry point to import createApi
import { createApi } from '@reduxjs/toolkit/query/react';

import { baseQuery } from '@/services/baseQuery';

import type {
  Workspace,
  WorkspaceReviewWorkflow,
  WorkspaceStatusTransition,
} from '@/types/Workspaces';

export interface WorkspacesListResponse {
  data: Workspace[];
  activeWorkspaceId: string | null;
  // Whether the current user may create a workspace.
  canCreate: boolean;
}

// Present only with the canvas_workflows module.
export interface ReviewWorkflowsResponse {
  data: WorkspaceReviewWorkflow[];
  // The workflow a new workspace gets.
  default: string | null;
  // Whether the current user may choose a workspace's review workflow.
  canChoose: boolean;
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
    transitionWorkspaceStatus: builder.mutation<
      Workspace,
      { id: string; transition: WorkspaceStatusTransition }
    >({
      query: ({ id, transition }) => ({
        url: `/canvas/api/v0/workspaces/${id}/status`,
        method: 'POST',
        body: { transition },
      }),
      invalidatesTags: ['Workspaces'],
    }),
    scheduleWorkspacePublish: builder.mutation<
      Workspace,
      { id: string; publishAt: number }
    >({
      query: ({ id, publishAt }) => ({
        url: `/canvas/api/v0/workspaces/${id}/schedule`,
        method: 'POST',
        body: { publishAt },
      }),
      invalidatesTags: ['Workspaces'],
    }),
    getReviewWorkflows: builder.query<ReviewWorkflowsResponse, void>({
      query: () => '/canvas/api/v0/workspace-review-workflows',
    }),
    // A null workflow means the workspace needs no review.
    setWorkspaceReviewWorkflow: builder.mutation<
      Workspace,
      { id: string; workflow: string | null }
    >({
      query: ({ id, workflow }) => ({
        url: `/canvas/api/v0/workspaces/${id}/review-workflow`,
        method: 'POST',
        body: { workflow },
      }),
      invalidatesTags: ['Workspaces'],
    }),
    unscheduleWorkspacePublish: builder.mutation<Workspace, string>({
      query: (id) => ({
        url: `/canvas/api/v0/workspaces/${id}/schedule`,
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
  useTransitionWorkspaceStatusMutation,
  useScheduleWorkspacePublishMutation,
  useUnscheduleWorkspacePublishMutation,
  useGetReviewWorkflowsQuery,
  useSetWorkspaceReviewWorkflowMutation,
} = workspacesApi;
