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
  created_by: string | null; created_at: string;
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
  created_at: string; updated_at: string;
};
type AdAccountRow = {
  id: string; connection_id: string; client_id: string | null; meta_account_id: string; name: string; currency: string; timezone: string;
  account_status: number; available: boolean; created_at: string; updated_at: string;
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
        Args: { p_meta_user_id: string; p_name: string; p_expires_at: string | null; p_ciphertext: string; p_accounts: Json };
        Returns: number;
      };
      campaign_funnel: { Args: { p_client: string; p_since: string; p_until: string; p_tz: string }; Returns: Json };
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
