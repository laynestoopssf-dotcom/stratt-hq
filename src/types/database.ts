export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.2"
  }
  public: {
    Tables: {
      agent_cards: {
        Row: {
          agent_key: string
          allowed_tools: string[]
          autonomy_mode: string
          capabilities: string[]
          card: NonNullable<Json>
          created_at: string
          description: string
          id: string
          is_active: boolean
          name: string
          role: string
          role_title: string
          tier: number
          updated_at: string
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        ComputedFields: never
        Insert: {
          agent_key: string
          allowed_tools?: string[]
          autonomy_mode?: string
          capabilities?: string[]
          card?: NonNullable<Json>
          created_at?: string
          description?: string
          id?: string
          is_active?: boolean
          name: string
          role: string
          role_title: string
          tier: number
          updated_at?: string
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        Update: {
          agent_key?: string
          allowed_tools?: string[]
          autonomy_mode?: string
          capabilities?: string[]
          card?: NonNullable<Json>
          created_at?: string
          description?: string
          id?: string
          is_active?: boolean
          name?: string
          role?: string
          role_title?: string
          tier?: number
          updated_at?: string
          workspace_id?: Database["public"]["Enums"]["workspace_slug"]
        }
        Relationships: [
          {
            foreignKeyName: "agent_cards_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_runs: {
        Row: {
          agent_card_id: string | null
          completion_tokens: number
          created_at: string
          duration_ms: number
          estimated_cost_usd: number
          id: string
          model: string
          passed: boolean | null
          prompt_tokens: number
          run_type: string
          summary: string | null
          task_id: string | null
          total_tokens: number
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        ComputedFields: never
        Insert: {
          agent_card_id?: string | null
          completion_tokens?: number
          created_at?: string
          duration_ms?: number
          estimated_cost_usd?: number
          id?: string
          model: string
          passed?: boolean | null
          prompt_tokens?: number
          run_type: string
          summary?: string | null
          task_id?: string | null
          total_tokens?: number
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        Update: {
          agent_card_id?: string | null
          completion_tokens?: number
          created_at?: string
          duration_ms?: number
          estimated_cost_usd?: number
          id?: string
          model?: string
          passed?: boolean | null
          prompt_tokens?: number
          run_type?: string
          summary?: string | null
          task_id?: string | null
          total_tokens?: number
          workspace_id?: Database["public"]["Enums"]["workspace_slug"]
        }
        Relationships: [
          {
            foreignKeyName: "agent_runs_agent_card_id_fkey"
            columns: ["agent_card_id"]
            isOneToOne: false
            referencedRelation: "agent_cards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_runs_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "task_queue"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_runs_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      brand_wikis: {
        Row: {
          content_md: string
          created_at: string
          id: string
          is_active: boolean
          slug: string
          title: string
          updated_at: string
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        ComputedFields: never
        Insert: {
          content_md: string
          created_at?: string
          id?: string
          is_active?: boolean
          slug: string
          title: string
          updated_at?: string
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        Update: {
          content_md?: string
          created_at?: string
          id?: string
          is_active?: boolean
          slug?: string
          title?: string
          updated_at?: string
          workspace_id?: Database["public"]["Enums"]["workspace_slug"]
        }
        Relationships: [
          {
            foreignKeyName: "brand_wikis_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      dev_handoffs: {
        Row: {
          acceptance_criteria: string[]
          brief: string
          created_at: string
          diff_summary: string | null
          handoff_kind: string
          id: string
          pr_url: string | null
          render_spec: Json | null
          source_task_id: string | null
          spec_code: string
          status: Database["public"]["Enums"]["handoff_status"]
          target_files: string[]
          updated_at: string
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        ComputedFields: never
        Insert: {
          acceptance_criteria?: string[]
          brief?: string
          created_at?: string
          diff_summary?: string | null
          handoff_kind?: string
          id?: string
          pr_url?: string | null
          render_spec?: Json | null
          source_task_id?: string | null
          spec_code: string
          status?: Database["public"]["Enums"]["handoff_status"]
          target_files?: string[]
          updated_at?: string
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        Update: {
          acceptance_criteria?: string[]
          brief?: string
          created_at?: string
          diff_summary?: string | null
          handoff_kind?: string
          id?: string
          pr_url?: string | null
          render_spec?: Json | null
          source_task_id?: string | null
          spec_code?: string
          status?: Database["public"]["Enums"]["handoff_status"]
          target_files?: string[]
          updated_at?: string
          workspace_id?: Database["public"]["Enums"]["workspace_slug"]
        }
        Relationships: [
          {
            foreignKeyName: "dev_handoffs_source_task_id_fkey"
            columns: ["source_task_id"]
            isOneToOne: false
            referencedRelation: "task_queue"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dev_handoffs_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      doc_sync_logs: {
        Row: {
          content_hash: string
          created_at: string
          doc_url: string | null
          error_message: string | null
          id: string
          status: string
          summary_counts: NonNullable<Json>
          trigger_source: string
        }
        ComputedFields: never
        Insert: {
          content_hash: string
          created_at?: string
          doc_url?: string | null
          error_message?: string | null
          id?: string
          status: string
          summary_counts?: NonNullable<Json>
          trigger_source: string
        }
        Update: {
          content_hash?: string
          created_at?: string
          doc_url?: string | null
          error_message?: string | null
          id?: string
          status?: string
          summary_counts?: NonNullable<Json>
          trigger_source?: string
        }
        Relationships: []
      }
      kdp_book_plates: {
        Row: {
          caption: string | null
          created_at: string
          id: string
          plate_number: number
          project_id: string
          prompt: string
          revision_note: string | null
          status: string
          storage_path: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          caption?: string | null
          created_at?: string
          id?: string
          plate_number: number
          project_id: string
          prompt: string
          revision_note?: string | null
          status?: string
          storage_path?: string | null
          updated_at?: string
        }
        Update: {
          caption?: string | null
          created_at?: string
          id?: string
          plate_number?: number
          project_id?: string
          prompt?: string
          revision_note?: string | null
          status?: string
          storage_path?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "kdp_book_plates_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "kdp_book_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      kdp_book_projects: {
        Row: {
          author_imprint: string
          cover_approved: boolean
          cover_prompt: string | null
          cover_storage_path: string | null
          created_at: string
          id: string
          include_bleed: boolean
          interior_page_count: number
          kdp_metadata: NonNullable<Json>
          paper_type: string
          plate_count: number
          qr_bonus_headline: string | null
          qr_bonus_url: string
          source_task_id: string | null
          status: string
          subtitle: string | null
          title: string
          trim_height_in: number
          trim_width_in: number
          updated_at: string
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        ComputedFields: never
        Insert: {
          author_imprint?: string
          cover_approved?: boolean
          cover_prompt?: string | null
          cover_storage_path?: string | null
          created_at?: string
          id?: string
          include_bleed?: boolean
          interior_page_count?: number
          kdp_metadata?: NonNullable<Json>
          paper_type?: string
          plate_count?: number
          qr_bonus_headline?: string | null
          qr_bonus_url?: string
          source_task_id?: string | null
          status?: string
          subtitle?: string | null
          title: string
          trim_height_in?: number
          trim_width_in?: number
          updated_at?: string
          workspace_id?: Database["public"]["Enums"]["workspace_slug"]
        }
        Update: {
          author_imprint?: string
          cover_approved?: boolean
          cover_prompt?: string | null
          cover_storage_path?: string | null
          created_at?: string
          id?: string
          include_bleed?: boolean
          interior_page_count?: number
          kdp_metadata?: NonNullable<Json>
          paper_type?: string
          plate_count?: number
          qr_bonus_headline?: string | null
          qr_bonus_url?: string
          source_task_id?: string | null
          status?: string
          subtitle?: string | null
          title?: string
          trim_height_in?: number
          trim_width_in?: number
          updated_at?: string
          workspace_id?: Database["public"]["Enums"]["workspace_slug"]
        }
        Relationships: [
          {
            foreignKeyName: "kdp_book_projects_source_task_id_fkey"
            columns: ["source_task_id"]
            isOneToOne: false
            referencedRelation: "task_queue"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kdp_book_projects_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      kdp_royalty_entries: {
        Row: {
          asin: string | null
          created_at: string
          currency: string
          format: string
          id: string
          kenp_read: number
          marketplace: string
          net_units: number
          report_month: string
          row_hash: string
          royalty_amount: number
          title: string
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        ComputedFields: never
        Insert: {
          asin?: string | null
          created_at?: string
          currency?: string
          format: string
          id?: string
          kenp_read?: number
          marketplace?: string
          net_units?: number
          report_month: string
          row_hash: string
          royalty_amount?: number
          title: string
          workspace_id?: Database["public"]["Enums"]["workspace_slug"]
        }
        Update: {
          asin?: string | null
          created_at?: string
          currency?: string
          format?: string
          id?: string
          kenp_read?: number
          marketplace?: string
          net_units?: number
          report_month?: string
          row_hash?: string
          royalty_amount?: number
          title?: string
          workspace_id?: Database["public"]["Enums"]["workspace_slug"]
        }
        Relationships: [
          {
            foreignKeyName: "kdp_royalty_entries_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      outreach_emails: {
        Row: {
          agency_name: string | null
          body_text: string
          created_at: string
          deal_id: string
          error_note: string | null
          id: string
          resend_id: string | null
          scheduled_for: string | null
          sent_at: string | null
          status: string
          step_number: number
          subject: string
          task_id: string | null
          to_email: string
          to_name: string | null
          updated_at: string
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        ComputedFields: never
        Insert: {
          agency_name?: string | null
          body_text: string
          created_at?: string
          deal_id: string
          error_note?: string | null
          id?: string
          resend_id?: string | null
          scheduled_for?: string | null
          sent_at?: string | null
          status?: string
          step_number: number
          subject: string
          task_id?: string | null
          to_email: string
          to_name?: string | null
          updated_at?: string
          workspace_id?: Database["public"]["Enums"]["workspace_slug"]
        }
        Update: {
          agency_name?: string | null
          body_text?: string
          created_at?: string
          deal_id?: string
          error_note?: string | null
          id?: string
          resend_id?: string | null
          scheduled_for?: string | null
          sent_at?: string | null
          status?: string
          step_number?: number
          subject?: string
          task_id?: string | null
          to_email?: string
          to_name?: string | null
          updated_at?: string
          workspace_id?: Database["public"]["Enums"]["workspace_slug"]
        }
        Relationships: [
          {
            foreignKeyName: "outreach_emails_deal_id_fkey"
            columns: ["deal_id"]
            isOneToOne: false
            referencedRelation: "pipeline_deals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "outreach_emails_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "task_queue"
            referencedColumns: ["id"]
          },
        ]
      }
      pipeline_deals: {
        Row: {
          created_at: string
          entity_name: string
          external_ref: string | null
          id: string
          last_activity_at: string
          metadata: NonNullable<Json>
          stage: string
          track: string
          updated_at: string
          value_cents: number
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          entity_name: string
          external_ref?: string | null
          id?: string
          last_activity_at?: string
          metadata?: NonNullable<Json>
          stage: string
          track: string
          updated_at?: string
          value_cents?: number
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        Update: {
          created_at?: string
          entity_name?: string
          external_ref?: string | null
          id?: string
          last_activity_at?: string
          metadata?: NonNullable<Json>
          stage?: string
          track?: string
          updated_at?: string
          value_cents?: number
          workspace_id?: Database["public"]["Enums"]["workspace_slug"]
        }
        Relationships: [
          {
            foreignKeyName: "pipeline_deals_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      sla_heartbeats: {
        Row: {
          check_key: string
          created_at: string
          description: string
          id: string
          last_checked_at: string | null
          last_pass_at: string | null
          status: string
          threshold_minutes: number
          updated_at: string
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        ComputedFields: never
        Insert: {
          check_key: string
          created_at?: string
          description?: string
          id?: string
          last_checked_at?: string | null
          last_pass_at?: string | null
          status?: string
          threshold_minutes: number
          updated_at?: string
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        Update: {
          check_key?: string
          created_at?: string
          description?: string
          id?: string
          last_checked_at?: string | null
          last_pass_at?: string | null
          status?: string
          threshold_minutes?: number
          updated_at?: string
          workspace_id?: Database["public"]["Enums"]["workspace_slug"]
        }
        Relationships: [
          {
            foreignKeyName: "sla_heartbeats_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      stratt_memories: {
        Row: {
          category: string
          content: string
          created_at: string
          embedding: string | null
          fts: unknown
          id: string
          is_active: boolean
          is_pinned: boolean
          memory_key: string | null
          source: string
          updated_at: string
          workspace_id: Database["public"]["Enums"]["workspace_slug"] | null
        }
        ComputedFields: never
        Insert: {
          category?: string
          content: string
          created_at?: string
          embedding?: string | null
          fts?: never
          id?: string
          is_active?: boolean
          is_pinned?: boolean
          memory_key?: string | null
          source?: string
          updated_at?: string
          workspace_id?: Database["public"]["Enums"]["workspace_slug"] | null
        }
        Update: {
          category?: string
          content?: string
          created_at?: string
          embedding?: string | null
          fts?: never
          id?: string
          is_active?: boolean
          is_pinned?: boolean
          memory_key?: string | null
          source?: string
          updated_at?: string
          workspace_id?: Database["public"]["Enums"]["workspace_slug"] | null
        }
        Relationships: [
          {
            foreignKeyName: "stratt_memories_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      stratt_owners: {
        Row: {
          created_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          user_id?: string
        }
        Relationships: []
      }
      task_queue: {
        Row: {
          created_at: string
          critic_notes: string | null
          critic_passed: boolean
          deal_id: string | null
          draft_payload: NonNullable<Json>
          id: string
          skill_name: string
          status: Database["public"]["Enums"]["task_status"]
          supervisor_id: string | null
          title: string
          updated_at: string
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          critic_notes?: string | null
          critic_passed?: boolean
          deal_id?: string | null
          draft_payload?: NonNullable<Json>
          id?: string
          skill_name: string
          status?: Database["public"]["Enums"]["task_status"]
          supervisor_id?: string | null
          title: string
          updated_at?: string
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }
        Update: {
          created_at?: string
          critic_notes?: string | null
          critic_passed?: boolean
          deal_id?: string | null
          draft_payload?: NonNullable<Json>
          id?: string
          skill_name?: string
          status?: Database["public"]["Enums"]["task_status"]
          supervisor_id?: string | null
          title?: string
          updated_at?: string
          workspace_id?: Database["public"]["Enums"]["workspace_slug"]
        }
        Relationships: [
          {
            foreignKeyName: "task_queue_deal_id_fkey"
            columns: ["deal_id"]
            isOneToOne: false
            referencedRelation: "pipeline_deals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_queue_supervisor_same_workspace_fk"
            columns: ["supervisor_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "agent_cards"
            referencedColumns: ["id", "workspace_id"]
          },
          {
            foreignKeyName: "task_queue_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      voice_call_logs: {
        Row: {
          created_at: string
          decisions: NonNullable<Json>
          duration_seconds: number
          embedding: string | null
          ended_at: string | null
          follow_ups: NonNullable<Json>
          fts: unknown
          id: string
          session_key: string
          started_at: string
          summary_bullets: NonNullable<Json>
          summary_text: string
          tool_actions: NonNullable<Json>
          transcript_excerpt: string | null
          updated_at: string
          voice_name: string | null
          workspaces_touched: Database["public"]["Enums"]["workspace_slug"][]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          decisions?: NonNullable<Json>
          duration_seconds?: number
          embedding?: string | null
          ended_at?: string | null
          follow_ups?: NonNullable<Json>
          fts?: never
          id?: string
          session_key: string
          started_at?: string
          summary_bullets?: NonNullable<Json>
          summary_text?: string
          tool_actions?: NonNullable<Json>
          transcript_excerpt?: string | null
          updated_at?: string
          voice_name?: string | null
          workspaces_touched?: Database["public"]["Enums"]["workspace_slug"][]
        }
        Update: {
          created_at?: string
          decisions?: NonNullable<Json>
          duration_seconds?: number
          embedding?: string | null
          ended_at?: string | null
          follow_ups?: NonNullable<Json>
          fts?: never
          id?: string
          session_key?: string
          started_at?: string
          summary_bullets?: NonNullable<Json>
          summary_text?: string
          tool_actions?: NonNullable<Json>
          transcript_excerpt?: string | null
          updated_at?: string
          voice_name?: string | null
          workspaces_touched?: Database["public"]["Enums"]["workspace_slug"][]
        }
        Relationships: []
      }
      workspaces: {
        Row: {
          air_gapped: boolean
          autonomy_thresholds: NonNullable<Json>
          compliance_rules: NonNullable<Json>
          created_at: string
          description: string
          display_name: string
          id: Database["public"]["Enums"]["workspace_slug"]
          operating_stage: string
          theme_accent: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          air_gapped?: boolean
          autonomy_thresholds?: NonNullable<Json>
          compliance_rules?: NonNullable<Json>
          created_at?: string
          description?: string
          display_name: string
          id: Database["public"]["Enums"]["workspace_slug"]
          operating_stage?: string
          theme_accent: string
          updated_at?: string
        }
        Update: {
          air_gapped?: boolean
          autonomy_thresholds?: NonNullable<Json>
          compliance_rules?: NonNullable<Json>
          created_at?: string
          description?: string
          display_name?: string
          id?: Database["public"]["Enums"]["workspace_slug"]
          operating_stage?: string
          theme_accent?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      centravity_outbound_violations: {
        Args: { p_text: string }
        Returns: string[]
      }
      is_stratt_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      merge_reel_metadata: {
        Args: { p_approve?: boolean; p_patch: Json; p_task_id: string }
        Returns: {
          created_at: string
          critic_notes: string | null
          critic_passed: boolean
          deal_id: string | null
          draft_payload: NonNullable<Json>
          id: string
          skill_name: string
          status: Database["public"]["Enums"]["task_status"]
          supervisor_id: string | null
          title: string
          updated_at: string
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }[]
        SetofOptions: {
          from: "*"
          to: "task_queue"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      reel_metadata_keys: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      search_stratt_memory: {
        Args: {
          filter_workspace?: Database["public"]["Enums"]["workspace_slug"]
          match_count?: number
          query_embedding?: string
          query_text: string
        }
        Returns: {
          created_at: string
          keyword_rank: number
          record_id: string
          rrf_score: number
          semantic_rank: number
          snippet: string
          source_type: string
          title_or_category: string
          workspace_id: Database["public"]["Enums"]["workspace_slug"]
        }[]
      }
      stratt_sla_sweep: { Args: Record<PropertyKey, never>; Returns: number }
      validate_render_metadata: { Args: { payload: Json }; Returns: boolean }
    }
    Enums: {
      handoff_status: "queued" | "in_progress" | "pr_open" | "merged"
      task_status:
        | "researching"
        | "drafting"
        | "qc_review"
        | "awaiting_layne"
        | "approved"
        | "failed"
      workspace_slug:
        | "centravity"
        | "stoops_spokane"
        | "neon_safari"
        | "little_blueberry"
        | "bearded_apparel"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      handoff_status: ["queued", "in_progress", "pr_open", "merged"],
      task_status: [
        "researching",
        "drafting",
        "qc_review",
        "awaiting_layne",
        "approved",
        "failed",
      ],
      workspace_slug: [
        "centravity",
        "stoops_spokane",
        "neon_safari",
        "little_blueberry",
        "bearded_apparel",
      ],
    },
  },
} as const
