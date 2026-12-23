/**
 * Tipos do banco. Espelham supabase/migrations/20261203000000_initial_schema.sql.
 * Podem ser regenerados com:
 *   npx supabase gen types typescript --project-id <id> > src/types/database.ts
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type FormStatus = "draft" | "published";
export type ResponseStatus = "in_progress" | "completed";
export type FormEventType = "view" | "start" | "complete";

export type ClientKind = "agency" | "client";
export type ClientStatus = "active" | "paused" | "archived";
export type StageKind = "open" | "won" | "lost";
export type LeadSource = "manual" | "form" | "prospecting" | "referral" | "whatsapp" | "instagram" | "event" | "other";
export type ActivityType =
  | "note" | "call" | "whatsapp" | "email" | "meeting"
  | "created" | "form_response" | "stage_change" | "assigned" | "appointment" | "proposal" | "converted";
export type AppointmentStatus = "scheduled" | "done" | "no_show" | "canceled";
export type ProposalStatus = "draft" | "sent" | "accepted" | "rejected";
export type MemberRole = "owner" | "admin" | "traffic_manager" | "sdr" | "client_viewer";

type Table<Row, Required extends keyof Row = never> = {
  Row: Row;
  Insert: Partial<Row> & Pick<Row, Required>;
  Update: Partial<Row>;
  Relationships: [];
};

type ClientRow = {
  id: string; kind: ClientKind; name: string; slug: string; status: ClientStatus; segment: string | null; city: string | null;
  contact_name: string | null; contact_email: string | null; contact_phone: string | null; created_at: string; updated_at: string;
};
type StageRow = { id: string; client_id: string; name: string; kind: StageKind; position: number; is_qualified: boolean; created_at: string };
type LeadRow = {
  id: string; client_id: string; stage_id: string; name: string; company: string | null; phone: string | null; email: string | null;
  city: string | null; value_cents: number | null; owner_id: string | null; source: LeadSource; form_id: string | null; form_title: string | null;
  campaign: string | null; notes: string | null; lost_reason: string | null; converted_client_id: string | null; created_by: string | null;
  created_at: string; updated_at: string; stage_changed_at: string; closed_at: string | null; qualified_at: string | null; search: string;
};
type LeadSourceRow = {
  id: string; client_id: string; lead_id: string; form_id: string | null; form_title: string | null; response_id: string | null;
  utm_source: string | null; utm_medium: string | null; utm_campaign: string | null; utm_content: string | null; utm_term: string | null; utm_id: string | null; created_at: string;
};
type CampaignAnalysisRow = {
  id: string; client_id: string; ad_account_id: string | null; account_name: string; since: string; until: string; payload: Json;
  created_by: string | null; origin: "person" | "agent"; created_at: string;
};
type ActivityRow = {
  id: string; client_id: string; lead_id: string; type: ActivityType; body: string | null; meta: Json; author_id: string | null; created_at: string;
};
type AppointmentRow = {
  id: string; client_id: string; lead_id: string; title: string; starts_at: string; duration_minutes: number; location: string | null;
  status: AppointmentStatus; owner_id: string | null; created_by: string | null; created_at: string; updated_at: string;
};
type ProposalRow = {
  id: string; client_id: string; lead_id: string; title: string; amount_cents: number; billing: "monthly" | "one_time"; status: ProposalStatus;
  valid_until: string | null; url: string | null; created_by: string | null; created_at: string; updated_at: string;
};
type AuditRow = {
  id: number; client_id: string | null; actor_id: string | null; action: string; entity: string; entity_id: string | null; changes: Json; created_at: string;
};

export type MetaConnectionStatus = "active" | "expired";
type MetaConnectionRow = {
  id: string; meta_user_id: string; name: string; status: MetaConnectionStatus; expires_at: string | null; connected_by: string | null;
  created_at: string; updated_at: string; can_write: boolean;
};
type AdAccountRow = {
  id: string; connection_id: string; client_id: string | null; meta_account_id: string; name: string; currency: string; timezone: string;
  account_status: number; available: boolean; created_at: string; updated_at: string;
};

type OptimizerStop = { stopped_at: string | null; stopped_by: string | null; stop_reason: string | null };
export type OptimizerMode = "observe" | "approval" | "autonomy";
type OptimizerSettingsRow = OptimizerStop & {
  client_id: string; mode: OptimizerMode; max_change_pct: number; max_actions_per_day: number; cooldown_hours: number; max_account_daily: number | null;
  min_leads: number; min_impressions: number; min_days: number; autonomy_actions: string[]; updated_at: string;
};
type OptimizerRuleRow = {
  client_id: string; campaign_id: string; campaign_name: string; blocked: boolean; autonomy: boolean; min_daily: number | null; max_daily: number | null; updated_at: string;
};
type OptimizerRunRow = {
  id: string; client_id: string; ad_account_id: string | null; origin: "manual" | "scheduled"; since: string | null; until: string | null; created_count: number;
  notes: Json; error: string | null; created_by: string | null; created_at: string;
};
export type OptimizerStatus = "proposed" | "rejected" | "accepted" | "expired" | "executing" | "executed" | "failed" | "uncertain" | "undone";
type OptimizerActionRow = {
  id: string; client_id: string; ad_account_id: string | null; run_id: string | null; kind: string; level: "campaign" | "adset" | "ad"; object_id: string; object_name: string;
  campaign_id: string; campaign_name: string; currency: string; before: Json | null; after: Json | null; observed: Json | null; result: Json | null; details: Json;
  status: OptimizerStatus; origin: "human" | "autonomy" | null; note: string | null; error: string | null; undo_of: string | null; decided_by: string | null;
  decided_at: string | null; finished_at: string | null; created_at: string; expires_at: string;
};
type OptimizerEventRow = { id: number; action_id: string; client_id: string; actor_id: string | null; status: OptimizerStatus; details: Json; created_at: string };

type ProspectingSettingsRow = {
  id: boolean; enabled: boolean; daily_target: number; searches_per_day: number; min_score: number; ufs: string[]; contacts_per_day: number; sender_name: string; offer: string;
  privacy_email: string | null; meeting_owner: string | null; meeting_minutes: number; meeting_from: number; meeting_to: number; search_cursor: number; stopped_at: string | null; updated_at: string;
};
export type ProspectStatus = "found" | "no_site" | "unreachable" | "rejected" | "qualified" | "talking" | "human" | "meeting" | "opted_out" | "lost";
export type ProspectRow = {
  id: string; place_id: string | null; source: "google" | "inbound"; status: ProspectStatus; domain: string | null; site_url: string | null; name: string | null; phone: string | null;
  email: string | null; instagram: string | null; city: string | null; uf: string | null; signals: Json; score: number | null; tier: "A" | "B" | "C" | null; reasons: Json; strategy: Json;
  answers: Json; pending: string | null; human_reason: string | null; auto_replies: number; retry_at: string | null; lead_id: string | null; qualified_at: string | null; contacted_at: string | null;
  created_at: string; updated_at: string;
};
type ContactPermissionRow = {
  id: string; prospect_id: string; channel: "phone" | "whatsapp" | "email"; basis: "legitimate_interest" | "consent" | "inbound"; evidence: string; recorded_by: string | null; created_at: string; revoked_at: string | null;
};
export type ProspectMessageRow = {
  id: string; prospect_id: string; direction: "in" | "out"; channel: "phone" | "whatsapp" | "email"; kind: "inbound" | "reply" | "first" | "followup" | "human" | "optout" | "call"; body: string;
  status: "received" | "sending" | "sent" | "delivered" | "read" | "failed" | "uncertain" | "done"; intent: string | null; error: string | null; external_id: string | null; reply_to: string | null;
  author_id: string | null; handled_at: string | null; created_at: string;
};
type ProspectEventRow = { id: number; prospect_id: string; agent: string; action: string; detail: string | null; actor_id: string | null; created_at: string };
type ProspectingSearchRow = { id: number; term: string; city: string; uf: string; page: number; found: number | null; added: number | null; created_at: string };

export type AgentId = "intake" | "supervisor" | "researcher" | "sdr" | "analyst" | "optimizer";
export type AgentMode = "auto" | "approval" | "off";
export type TaskStatus = "waiting" | "queued" | "running" | "done" | "failed" | "blocked" | "rejected" | "cancelled" | "expired";
export type AgentRow = { id: AgentId; essential: boolean; mode: AgentMode; max_tasks_per_day: number | null; off_reason: string | null; enabled_at: string };
export type AgentTaskRow = {
  id: string; kind: string; agent: AgentId; client_id: string | null; subject: string; once_key: string | null; status: TaskStatus; origin: "schedule" | "event" | "agent"; parent_id: string | null;
  attempts: number; rerun: boolean; not_before: string; lease_until: string | null; token: string | null; summary: string | null; result: Json; error: string | null; note: string | null;
  decided_by: string | null; decided_at: string | null; started_at: string | null; finished_at: string | null; created_at: string;
};

export type Database = {
  public: {
    Tables: {
      app_admins: {
        Row: { user_id: string; created_at: string };
        Insert: { user_id: string; created_at?: string };
        Update: { user_id?: string; created_at?: string };
        Relationships: [];
      };
      clients: Table<ClientRow, "name" | "slug">;
      profiles: Table<{ user_id: string; full_name: string }, "user_id" | "full_name">;
      audit_log: Table<AuditRow, "action" | "entity">;
      crm_stages: Table<StageRow, "client_id" | "name" | "position">;
      crm_leads: Table<LeadRow, "client_id" | "name">;
      crm_lead_sources: Table<LeadSourceRow, "client_id" | "lead_id">;
      crm_activities: Table<ActivityRow, "client_id" | "lead_id" | "type">;
      crm_appointments: Table<AppointmentRow, "client_id" | "lead_id" | "title" | "starts_at">;
      crm_proposals: Table<ProposalRow, "client_id" | "lead_id" | "title" | "amount_cents">;
      meta_connections: Table<MetaConnectionRow, "meta_user_id" | "name">;
      meta_connection_tokens: Table<{ connection_id: string; ciphertext: string }, "connection_id" | "ciphertext">;
      ad_accounts: Table<AdAccountRow, "connection_id" | "meta_account_id">;
      meta_cache: Table<{ ad_account_id: string; key: string; payload: Json; fetched_at: string }, "ad_account_id" | "key" | "payload">;
      campaign_analyses: Table<CampaignAnalysisRow, "client_id" | "account_name" | "since" | "until" | "payload">;
      orchestrator_settings: Table<{ id: boolean; stopped_at: string | null; stopped_by: string | null; last_run_at: string | null }>;
      agents: Table<AgentRow>;
      agent_permissions: Table<{ id: string; agent: AgentId; capability: string; granted: boolean }>;
      agent_client_rules: Table<{ id: string; agent: AgentId; client_id: string; paused_at: string | null; reason: string | null; released_at: string }>;
      agent_tasks: Table<AgentTaskRow>;
      agent_task_events: Table<{ id: number; task_id: string; status: TaskStatus; detail: string | null; actor_id: string | null; created_at: string }>;
      orchestrator_reports: Table<{ id: string; since: string; until: string; payload: Json; created_at: string }>;
      prospecting_settings: Table<ProspectingSettingsRow>;
      prospecting_searches: Table<ProspectingSearchRow, "term" | "city" | "uf">;
      prospects: Table<ProspectRow>;
      contact_permissions: Table<ContactPermissionRow, "prospect_id">;
      prospect_messages: Table<ProspectMessageRow, "prospect_id">;
      prospect_events: Table<ProspectEventRow, "prospect_id">;
      optimizer_global: Table<OptimizerStop & { id: boolean }, never>;
      optimizer_settings: Table<OptimizerSettingsRow, "client_id">;
      optimizer_campaign_rules: Table<OptimizerRuleRow, "client_id" | "campaign_id">;
      optimizer_runs: Table<OptimizerRunRow, "client_id">;
      optimizer_actions: Table<OptimizerActionRow, "client_id">;
      optimizer_events: Table<OptimizerEventRow, "action_id">;
      forms: {
        Row: {
          client_id: string;
          id: string;
          title: string;
          slug: string;
          description: string | null;
          status: FormStatus;
          schema: Json;
          design_settings: Json;
          meta_pixel_id: string | null;
          tracking_settings: Json;
          published_schema: Json | null;
          published_design_settings: Json | null;
          published_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          client_id?: string;
          id?: string;
          title: string;
          slug: string;
          description?: string | null;
          status?: FormStatus;
          schema?: Json;
          design_settings?: Json;
          meta_pixel_id?: string | null;
          tracking_settings?: Json;
          published_schema?: Json | null;
          published_design_settings?: Json | null;
          published_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          client_id?: string;
          id?: string;
          title?: string;
          slug?: string;
          description?: string | null;
          status?: FormStatus;
          schema?: Json;
          design_settings?: Json;
          meta_pixel_id?: string | null;
          tracking_settings?: Json;
          published_schema?: Json | null;
          published_design_settings?: Json | null;
          published_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      responses: {
        Row: {
          id: string;
          form_id: string;
          answers: Json;
          status: ResponseStatus;
          session_id: string | null;
          metadata: Json;
          created_at: string;
          updated_at: string;
          completed_at: string | null;
        };
        Insert: {
          id?: string;
          form_id: string;
          answers?: Json;
          status?: ResponseStatus;
          session_id?: string | null;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
          completed_at?: string | null;
        };
        Update: {
          answers?: Json;
          status?: ResponseStatus;
          metadata?: Json;
          updated_at?: string;
          completed_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "responses_form_id_fkey";
            columns: ["form_id"];
            isOneToOne: false;
            referencedRelation: "forms";
            referencedColumns: ["id"];
          },
        ];
      };
      form_events: {
        Row: { id: string; form_id: string; event_type: FormEventType; session_id: string; utm_id: string | null; utm_campaign: string | null; created_at: string };
        Insert: { id?: string; form_id: string; event_type: FormEventType; session_id: string; utm_id?: string | null; utm_campaign?: string | null; created_at?: string };
        Update: { event_type?: FormEventType };
        Relationships: [
          {
            foreignKeyName: "form_events_form_id_fkey";
            columns: ["form_id"];
            isOneToOne: false;
            referencedRelation: "forms";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      consume_rate_limit: { Args: { p_key: string; p_limit: number; p_window_seconds: number }; Returns: boolean };
      my_access: {
        Args: Record<PropertyKey, never>;
        Returns: { client_id: string; kind: ClientKind; name: string; slug: string; status: ClientStatus; role: MemberRole; permissions: string[] }[];
      };
      add_member: { Args: { p_email: string; p_full_name: string; p_role: string; p_client_id?: string }; Returns: string };
      remove_member: { Args: { p_user_id: string; p_client_id?: string }; Returns: undefined };
      list_team: {
        Args: Record<PropertyKey, never>;
        Returns: { user_id: string; full_name: string | null; email: string; role: MemberRole; client_id: string | null; client_name: string | null }[];
      };
      assignable_people: { Args: { p_client: string }; Returns: { user_id: string; full_name: string }[] };
      convert_lead_to_client: { Args: { p_lead: string; p_slug: string }; Returns: string };
      crm_filter_options: { Args: { p_client: string }; Returns: Json };
      crm_report: { Args: { p_client: string; p_from?: string; p_to?: string }; Returns: Json };
      log_crm_export: { Args: { p_client: string; p_rows: number }; Returns: undefined };
      process_crm_intake: { Args: { p_limit?: number }; Returns: number };
      crm_intake_failures: {
        Args: Record<PropertyKey, never>;
        Returns: { response_id: string; attempts: number; last_error: string | null; created_at: string }[];
      };
      retry_crm_intake: { Args: Record<PropertyKey, never>; Returns: number };
      save_meta_connection: {
        Args: { p_meta_user_id: string; p_name: string; p_expires_at: string | null; p_ciphertext: string; p_accounts: Json; p_can_write?: boolean };
        Returns: number;
      };
      campaign_funnel: { Args: { p_client: string; p_since: string; p_until: string; p_tz: string }; Returns: Json };
      prospect_claim_search: { Args: { p_term: string; p_city: string; p_uf: string; p_page: number; p_force?: boolean }; Returns: number | null };
      prospect_register: { Args: { p_search: number; p_places: Json }; Returns: { id: string; place_id: string }[] };
      prospect_save_research: { Args: { p_id: string; p: Json }; Returns: string | null };
      prospect_inbound: { Args: { p_channel: string; p_address: string; p_external_id: string; p_body: string; p_name?: string }; Returns: string | null };
      prospect_claim_send: { Args: { p_id: string; p_channel: string; p_kind: string; p_body: string; p_reply_to?: string; p_template?: boolean; p_author?: string }; Returns: string };
      prospect_finish_send: { Args: { p_message: string; p_status: string; p_external_id?: string; p_error?: string }; Returns: undefined };
      prospect_delivery: { Args: { p_external_id: string; p_status: string; p_error?: string }; Returns: undefined };
      prospect_apply: { Args: { p_message: string; p_intent: string; p?: Json }; Returns: string | null };
      prospect_busy: { Args: Record<PropertyKey, never>; Returns: { starts_at: string; minutes: number }[] };
      agent_book: { Args: { p_id: string; p_starts_at: string }; Returns: string };
      agent_enqueue: { Args: { p_kind: string; p_client: string | null; p_subject: string; p_origin: "schedule" | "event" | "agent"; p_once_key?: string; p_parent?: string }; Returns: string | null };
      agent_claim: { Args: { p_max_seconds?: number; p_task?: string }; Returns: Json };
      agent_finish: { Args: { p_task: string; p_token: string; p_ok: boolean; p_summary?: string; p_result?: Json; p_error?: string; p_retry?: boolean }; Returns: TaskStatus | "stale" };
      agent_hand_off: { Args: { p_parent: string; p_kind: string }; Returns: string | null };
      agent_decide: { Args: { p_task: string; p_approve: boolean; p_note?: string }; Returns: undefined };
      agent_retry: { Args: { p_task: string }; Returns: undefined };
      agent_cancel: { Args: { p_task: string }; Returns: undefined };
      save_agent: { Args: { p_agent: string; p_mode: string; p_max: number }; Returns: undefined };
      set_agent_permission: { Args: { p_agent: string; p_capability: string; p_granted: boolean }; Returns: undefined };
      set_agent_client_pause: { Args: { p_agent: string; p_client: string; p_paused: boolean }; Returns: undefined };
      orchestrator_plan: { Args: Record<PropertyKey, never>; Returns: number };
      orchestrator_save_report: { Args: { p_since: string }; Returns: string | null };
      orchestrator_report: { Args: { p_since: string; p_until: string }; Returns: Json };
      agency_panel: { Args: { p_since: string; p_until: string }; Returns: Json };
      client_panel: { Args: { p_client: string; p_since: string; p_until: string }; Returns: Json };
      orchestrator_alerts: { Args: Record<PropertyKey, never>; Returns: { kind: string; client_id: string | null; amount: number; since: string | null; detail: string | null }[] };
      orchestrator_stop: { Args: Record<PropertyKey, never>; Returns: undefined };
      orchestrator_resume: { Args: Record<PropertyKey, never>; Returns: undefined };
      prospect_book: { Args: { p_id: string; p_starts_at: string }; Returns: string };
      save_prospecting_settings: { Args: { p: Json }; Returns: undefined };
      prospecting_set_stopped: { Args: { p_stopped: boolean }; Returns: undefined };
      prospect_record_call: { Args: { p_id: string; p_outcome: string; p_note?: string; p_who?: string; p_email?: string; p_phone?: string }; Returns: undefined };
      prospect_assign: { Args: { p_id: string; p_human: boolean }; Returns: undefined };
      prospect_opt_out: { Args: { p_id: string }; Returns: undefined };
      prospect_erase: { Args: { p_id: string }; Returns: undefined };
      prospecting_summary: { Args: Record<PropertyKey, never>; Returns: Json };
      optimizer_decide: { Args: { p_action: string; p_approve: boolean; p_note?: string }; Returns: OptimizerStatus };
      optimizer_undo: { Args: { p_action: string }; Returns: string };
      optimizer_validations: { Args: { p_client: string }; Returns: { kind: string; decided: number; executed: number; first_at: string | null; ok: boolean }[] };
      optimizer_claim_autonomous: { Args: { p_action: string }; Returns: string | null };
      optimizer_still_allowed: { Args: { p_action: string }; Returns: boolean };
      optimizer_finish: { Args: { p_action: string; p_status: OptimizerStatus; p_observed?: Json; p_result?: Json; p_error?: string }; Returns: undefined };
      optimizer_save_run: {
        Args: { p_client: string; p_account: string; p_origin: "manual" | "scheduled"; p_created_by: string | null; p_since: string; p_until: string; p_actions?: Json; p_notes?: Json; p_error?: string };
        Returns: string;
      };
      optimizer_funnel: { Args: { p_client: string; p_since: string; p_until: string; p_tz: string }; Returns: Json };
      optimizer_ad_quality: {
        Args: { p_client: string; p_since: string; p_until: string; p_tz: string };
        Returns: { utm_id: string | null; utm_campaign: string | null; utm_content: string; leads: number; qualified: number; pending: number }[];
      };
      save_optimizer_settings: { Args: { p_client: string; p: Json }; Returns: undefined };
      save_optimizer_rule: {
        Args: { p_client: string; p_campaign: string; p_name: string; p_blocked: boolean; p_autonomy: boolean; p_min?: number | null; p_max?: number | null };
        Returns: undefined;
      };
      optimizer_stop: { Args: { p_client?: string; p_reason?: string }; Returns: undefined };
      optimizer_resume: { Args: { p_client?: string }; Returns: undefined };
      sync_ad_accounts: { Args: { p_connection: string; p_accounts: Json }; Returns: number };
      delete_meta_connection: { Args: { p_connection: string }; Returns: undefined };
      forget_meta_user: { Args: { p_meta_user_id: string }; Returns: boolean };
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};

export type FormRow = Database["public"]["Tables"]["forms"]["Row"];
export type ResponseRow = Database["public"]["Tables"]["responses"]["Row"];
export type FormEventRow = Database["public"]["Tables"]["form_events"]["Row"];
