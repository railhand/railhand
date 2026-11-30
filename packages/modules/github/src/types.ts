// The parts of the GitHub REST answers that this module reads. Other fields are ignored.

export interface ApiUser {
  login: string;
  type?: string;
}

export interface ApiPull {
  number: number;
  node_id?: string;
  html_url: string;
  state: string;
  draft?: boolean;
  title: string;
  body?: string | null;
  user?: ApiUser | null;
  labels?: { name: string }[];
  head: { ref: string; sha: string; repo?: { full_name: string } | null };
  base: { ref: string };
  merged?: boolean;
  mergeable_state?: string;
}

export interface ApiFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
  previous_filename?: string;
}

export interface ApiCommit {
  sha: string;
  commit: { message: string; author?: { name?: string } | null };
  author?: ApiUser | null;
}

export interface ApiReview {
  id: number;
  user?: ApiUser | null;
  body?: string | null;
  state: string;
  html_url?: string;
  submitted_at?: string | null;
}

export interface ApiCheckRun {
  id: number;
  name: string;
  status: string;
  conclusion?: string | null;
  html_url?: string | null;
  details_url?: string | null;
}

export interface ApiStatus {
  id: number;
  context: string;
  state: string;
  target_url?: string | null;
}

export interface ApiRequestedReviewers {
  users?: ApiUser[];
  teams?: { slug: string }[];
}
