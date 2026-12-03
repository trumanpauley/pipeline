export type PersonKind = 'undergrad' | 'recent-grad' | 'alumni' | 'professional' | 'staff';
export type Help = 'high' | 'medium' | 'low';
export type PipelineKind = 'team' | 'house' | 'college' | 'club' | 'class' | 'internship' | 'company' | 'alumni';

export interface Experience {
  org: string;
  title: string;
  when: string;
}

export interface Person {
  id: string;
  name: string;
  /** Current occupation, e.g. "Analyst" */
  title: string;
  /** Current organisation / school */
  org: string;
  education: string;
  gradYear: number | null;
  kind: PersonKind;
  experience: Experience[];
  pipelines: string[];
  interests: string[];
  /** Relationship strength with John, 0 (no direct tie) to 5 (very close). */
  bond: number;
  help: Help;
  location: string;
  /** Hue 0–360, used for the generated avatar. */
  hue: number;
}

export interface Pipeline {
  id: string;
  name: string;
  kind: PipelineKind;
  tagline: string;
  description: string;
  /** Gradient hues for the card. */
  hue: [number, number];
  /** Displayed member count, when the community is larger than the people modelled in the demo. */
  members?: number;
  /** John's own pipelines are `mine`; the rest can be discovered. */
  mine: boolean;
}

export interface Post {
  id: string;
  pipeline: string;
  author: string;
  kind: 'ask' | 'update' | 'win' | 'event';
  text: string;
  ago: string;
  helpers?: string[];
}

export interface Opportunity {
  id: string;
  pipeline: string;
  by: string;
  type: 'Internship' | 'Referral' | 'Coffee chat' | 'Advice';
  title: string;
  org: string;
  text: string;
}

export interface Notice {
  id: string;
  kind: 'intro' | 'ask' | 'join' | 'update';
  text: string;
  ago: string;
  pipeline?: string;
  person?: string;
}
