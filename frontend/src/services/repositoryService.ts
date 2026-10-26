import { mockRepositories } from "@/data/mockRepositories";
import type { Repository } from "@/types/repository";

export interface IRepositoryService {
  getRepositories(): Repository[];
  getRepositoryById(id: string): Repository | undefined;
  syncRepository(id: string): Promise<{ success: boolean; message: string }>;
}

/**
 * Returns all available repositories from mock data.
 */
export function getRepositories(): Repository[] {
  return mockRepositories;
}

/**
 * Finds a repository by its ID.
 */
export function getRepositoryById(id: string): Repository | undefined {
  return mockRepositories.find((repo) => repo.id === id);
}

/**
 * Simulates syncing / refreshing a repository's metadata & index.
 * Resolves after a realistic short delay.
 */
export async function syncRepository(id: string): Promise<{ success: boolean; message: string }> {
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const repo = getRepositoryById(id);
  return {
    success: true,
    message: repo ? `Synced ${repo.fullName} branch context` : "Repository refreshed",
  };
}

export const repositoryService: IRepositoryService = {
  getRepositories,
  getRepositoryById,
  syncRepository,
};
