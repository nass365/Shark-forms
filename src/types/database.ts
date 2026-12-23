/**
 * Tipos do banco. Espelham supabase/migrations/20261203000000_initial_schema.sql.
 * Podem ser regenerados com:
 *   npx supabase gen types typescript --project-id <id> > src/types/database.ts
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type FormStatus = "draft" | "published";
export type ResponseStatus = "in_progress" | "completed";
export type FormEventType = "view" | "start" | "complete";

export type Database = {
  public: {
    Tables: {
      app_admins: {
        Row: { user_id: string; created_at: string };
        Insert: { user_id: string; created_at?: string };
        Update: { user_id?: string; created_at?: string };
        Relationships: [];
      };
      forms: {
        Row: {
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
        Row: { id: string; form_id: string; event_type: FormEventType; session_id: string; created_at: string };
        Insert: { id?: string; form_id: string; event_type: FormEventType; session_id: string; created_at?: string };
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
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};

export type FormRow = Database["public"]["Tables"]["forms"]["Row"];
export type ResponseRow = Database["public"]["Tables"]["responses"]["Row"];
export type FormEventRow = Database["public"]["Tables"]["form_events"]["Row"];
