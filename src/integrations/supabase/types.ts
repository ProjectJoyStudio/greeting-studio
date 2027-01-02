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
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      accounting_access: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          note: string | null
          permissions: string[]
          updated_at: string
          updated_by: string | null
          user_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          note?: string | null
          permissions?: string[]
          updated_at?: string
          updated_by?: string | null
          user_id: string
          version?: number
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          note?: string | null
          permissions?: string[]
          updated_at?: string
          updated_by?: string | null
          user_id?: string
          version?: number
        }
        Relationships: []
      }
      accounting_capture_queue: {
        Row: {
          attempts: number
          connection_key: string
          enqueued_at: string
          id: number
          last_attempt_at: string | null
          last_error: string | null
          row_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          connection_key: string
          enqueued_at?: string
          id?: never
          last_attempt_at?: string | null
          last_error?: string | null
          row_id: string
        }
        Update: {
          attempts?: number
          connection_key?: string
          enqueued_at?: string
          id?: never
          last_attempt_at?: string | null
          last_error?: string | null
          row_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounting_capture_queue_connection_key_fkey"
            columns: ["connection_key"]
            isOneToOne: false
            referencedRelation: "accounting_connections"
            referencedColumns: ["key"]
          },
        ]
      }
      accounting_categories: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          deactivated_at: string | null
          id: string
          kind: string
          name: string
          updated_at: string
          updated_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          deactivated_at?: string | null
          id?: string
          kind: string
          name: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          deactivated_at?: string | null
          id?: string
          kind?: string
          name?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: []
      }
      accounting_charity_allocations: {
        Row: {
          amount: number
          collection_id: string
          record_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          collection_id: string
          record_id: string
        }
        Update: {
          amount?: number
          collection_id?: string
          record_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounting_charity_allocations_collection_id_fkey"
            columns: ["collection_id"]
            isOneToOne: false
            referencedRelation: "charity_collections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounting_charity_allocations_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: false
            referencedRelation: "accounting_records"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_charity_associations: {
        Row: {
          confirmation_id: string
          record_id: string
        }
        ComputedFields: never
        Insert: {
          confirmation_id: string
          record_id: string
        }
        Update: {
          confirmation_id?: string
          record_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounting_charity_associations_confirmation_id_fkey"
            columns: ["confirmation_id"]
            isOneToOne: false
            referencedRelation: "charity_transfer_confirmations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounting_charity_associations_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: false
            referencedRelation: "accounting_records"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_charity_transfers: {
        Row: {
          country: string | null
          document_ref: string | null
          purpose: string
          record_id: string
        }
        ComputedFields: never
        Insert: {
          country?: string | null
          document_ref?: string | null
          purpose: string
          record_id: string
        }
        Update: {
          country?: string | null
          document_ref?: string | null
          purpose?: string
          record_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounting_charity_transfers_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: true
            referencedRelation: "accounting_records"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_connections: {
        Row: {
          capture_mode: string
          created_at: string
          history_cursor: Json | null
          history_done_at: string | null
          history_mode: string
          key: string
          last_error: string | null
          last_error_at: string | null
          last_recorded_at: string | null
          source_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          capture_mode?: string
          created_at?: string
          history_cursor?: Json | null
          history_done_at?: string | null
          history_mode?: string
          key: string
          last_error?: string | null
          last_error_at?: string | null
          last_recorded_at?: string | null
          source_id?: string | null
          updated_at?: string
        }
        Update: {
          capture_mode?: string
          created_at?: string
          history_cursor?: Json | null
          history_done_at?: string | null
          history_mode?: string
          key?: string
          last_error?: string | null
          last_error_at?: string | null
          last_recorded_at?: string | null
          source_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounting_connections_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: true
            referencedRelation: "accounting_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_control_checks: {
        Row: {
          checked_at: string
          completed_at: string | null
          detail: NonNullable<Json>
          rule: string
          state: string
        }
        ComputedFields: never
        Insert: {
          checked_at: string
          completed_at?: string | null
          detail?: NonNullable<Json>
          rule: string
          state: string
        }
        Update: {
          checked_at?: string
          completed_at?: string | null
          detail?: NonNullable<Json>
          rule?: string
          state?: string
        }
        Relationships: []
      }
      accounting_control_events: {
        Row: {
          actor: string | null
          created_at: string
          event: string
          id: number
          level: string
          warning_id: string
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          created_at?: string
          event: string
          id?: never
          level: string
          warning_id: string
        }
        Update: {
          actor?: string | null
          created_at?: string
          event?: string
          id?: never
          level?: string
          warning_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounting_control_events_warning_id_fkey"
            columns: ["warning_id"]
            isOneToOne: false
            referencedRelation: "accounting_control_warnings"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_control_settings: {
        Row: {
          balance_min_amount: number | null
          balance_red_percent: number | null
          balance_yellow_percent: number | null
          enabled: boolean
          freshness_red_hours: number | null
          freshness_yellow_hours: number | null
          id: boolean
          increase_min_amount: number | null
          increase_red_percent: number | null
          increase_yellow_percent: number | null
          interval_minutes: number | null
          reconcile_red_percent: number | null
          reconcile_yellow_percent: number | null
          rules: NonNullable<Json>
          start_date: string | null
          statement_red_days: number | null
          statement_reminder_days: number | null
          statement_yellow_days: number | null
          updated_at: string
          updated_by: string | null
          version: number
          accounting_control_settings_json: Json | null
        }
        ComputedFields: "accounting_control_settings_json"
        Insert: {
          balance_min_amount?: number | null
          balance_red_percent?: number | null
          balance_yellow_percent?: number | null
          enabled?: boolean
          freshness_red_hours?: number | null
          freshness_yellow_hours?: number | null
          id?: boolean
          increase_min_amount?: number | null
          increase_red_percent?: number | null
          increase_yellow_percent?: number | null
          interval_minutes?: number | null
          reconcile_red_percent?: number | null
          reconcile_yellow_percent?: number | null
          rules?: NonNullable<Json>
          start_date?: string | null
          statement_red_days?: number | null
          statement_reminder_days?: number | null
          statement_yellow_days?: number | null
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          balance_min_amount?: number | null
          balance_red_percent?: number | null
          balance_yellow_percent?: number | null
          enabled?: boolean
          freshness_red_hours?: number | null
          freshness_yellow_hours?: number | null
          id?: boolean
          increase_min_amount?: number | null
          increase_red_percent?: number | null
          increase_yellow_percent?: number | null
          interval_minutes?: number | null
          reconcile_red_percent?: number | null
          reconcile_yellow_percent?: number | null
          rules?: NonNullable<Json>
          start_date?: string | null
          statement_red_days?: number | null
          statement_reminder_days?: number | null
          statement_yellow_days?: number | null
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: []
      }
      accounting_control_state: {
        Row: {
          id: boolean
          last_attempt_at: string | null
          last_error: string | null
          last_error_at: string | null
          last_success_at: string | null
          last_trigger: string | null
          lease_token: string | null
          lease_until: string | null
          runs: number
        }
        ComputedFields: never
        Insert: {
          id?: boolean
          last_attempt_at?: string | null
          last_error?: string | null
          last_error_at?: string | null
          last_success_at?: string | null
          last_trigger?: string | null
          lease_token?: string | null
          lease_until?: string | null
          runs?: number
        }
        Update: {
          id?: boolean
          last_attempt_at?: string | null
          last_error?: string | null
          last_error_at?: string | null
          last_success_at?: string | null
          last_trigger?: string | null
          lease_token?: string | null
          lease_until?: string | null
          runs?: number
        }
        Relationships: []
      }
      accounting_control_warnings: {
        Row: {
          acknowledged_at: string | null
          acknowledged_by: string | null
          detail: NonNullable<Json>
          fingerprint: string
          first_level: string
          id: string
          last_seen_at: string
          level: string
          needs: string[]
          opened_at: string
          reminded_at: string | null
          resolution: string | null
          resolved_at: string | null
          rule: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          detail?: NonNullable<Json>
          fingerprint: string
          first_level: string
          id?: string
          last_seen_at?: string
          level: string
          needs: string[]
          opened_at?: string
          reminded_at?: string | null
          resolution?: string | null
          resolved_at?: string | null
          rule: string
          updated_at?: string
        }
        Update: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          detail?: NonNullable<Json>
          fingerprint?: string
          first_level?: string
          id?: string
          last_seen_at?: string
          level?: string
          needs?: string[]
          opened_at?: string
          reminded_at?: string | null
          resolution?: string | null
          resolved_at?: string | null
          rule?: string
          updated_at?: string
        }
        Relationships: []
      }
      accounting_credit_days: {
        Row: {
          bucket: string
          credits: number
          day: string
          direction: number
          time_zone: string
          txn_count: number
          txn_type: string
        }
        ComputedFields: never
        Insert: {
          bucket: string
          credits: number
          day: string
          direction: number
          time_zone: string
          txn_count: number
          txn_type: string
        }
        Update: {
          bucket?: string
          credits?: number
          day?: string
          direction?: number
          time_zone?: string
          txn_count?: number
          txn_type?: string
        }
        Relationships: []
      }
      accounting_credit_months: {
        Row: {
          computed_at: string
          computed_by: string | null
          month: string
          time_zone: string
        }
        ComputedFields: never
        Insert: {
          computed_at?: string
          computed_by?: string | null
          month: string
          time_zone: string
        }
        Update: {
          computed_at?: string
          computed_by?: string | null
          month?: string
          time_zone?: string
        }
        Relationships: []
      }
      accounting_departments: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          deactivated_at: string | null
          id: string
          name: string
          updated_at: string
          updated_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          deactivated_at?: string | null
          id?: string
          name: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          deactivated_at?: string | null
          id?: string
          name?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: []
      }
      accounting_document_checks: {
        Row: {
          checksum: string | null
          completed_at: string | null
          document_id: string
          lease_token: string | null
          lease_until: string | null
          mismatches: number
          object_etag: string
          offset_bytes: number
          purpose: string
          resets: number
          result: string | null
          size_bytes: number
          started_at: string
          started_by: string
          updated_at: string
          words: Json | null
        }
        ComputedFields: never
        Insert: {
          checksum?: string | null
          completed_at?: string | null
          document_id: string
          lease_token?: string | null
          lease_until?: string | null
          mismatches?: number
          object_etag: string
          offset_bytes?: number
          purpose: string
          resets?: number
          result?: string | null
          size_bytes: number
          started_at?: string
          started_by: string
          updated_at?: string
          words?: Json | null
        }
        Update: {
          checksum?: string | null
          completed_at?: string | null
          document_id?: string
          lease_token?: string | null
          lease_until?: string | null
          mismatches?: number
          object_etag?: string
          offset_bytes?: number
          purpose?: string
          resets?: number
          result?: string | null
          size_bytes?: number
          started_at?: string
          started_by?: string
          updated_at?: string
          words?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "accounting_document_checks_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: true
            referencedRelation: "accounting_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_document_deletions: {
        Row: {
          attempts: number
          authorized_at: string
          authorized_by: string
          backup_at: string | null
          backup_state: string
          completed_at: string | null
          document_id: string
          id: string
          last_authorized_at: string | null
          last_authorized_by: string | null
          last_error: string | null
          last_reason: string | null
          lease_until: string | null
          primary_at: string | null
          primary_state: string
          reason: string
          snapshot: NonNullable<Json>
          token: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          authorized_at?: string
          authorized_by: string
          backup_at?: string | null
          backup_state?: string
          completed_at?: string | null
          document_id: string
          id?: string
          last_authorized_at?: string | null
          last_authorized_by?: string | null
          last_error?: string | null
          last_reason?: string | null
          lease_until?: string | null
          primary_at?: string | null
          primary_state?: string
          reason: string
          snapshot: NonNullable<Json>
          token?: string | null
        }
        Update: {
          attempts?: number
          authorized_at?: string
          authorized_by?: string
          backup_at?: string | null
          backup_state?: string
          completed_at?: string | null
          document_id?: string
          id?: string
          last_authorized_at?: string | null
          last_authorized_by?: string | null
          last_error?: string | null
          last_reason?: string | null
          lease_until?: string | null
          primary_at?: string | null
          primary_state?: string
          reason?: string
          snapshot?: NonNullable<Json>
          token?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "accounting_document_deletions_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: true
            referencedRelation: "accounting_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_document_holds: {
        Row: {
          document_id: string
          id: string
          kind: string
          placed_at: string
          placed_by: string
          reason: string
          release_reason: string | null
          released_at: string | null
          released_by: string | null
        }
        ComputedFields: never
        Insert: {
          document_id: string
          id?: string
          kind: string
          placed_at?: string
          placed_by: string
          reason: string
          release_reason?: string | null
          released_at?: string | null
          released_by?: string | null
        }
        Update: {
          document_id?: string
          id?: string
          kind?: string
          placed_at?: string
          placed_by?: string
          reason?: string
          release_reason?: string | null
          released_at?: string | null
          released_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "accounting_document_holds_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "accounting_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_document_retention: {
        Row: {
          active: boolean
          doc_type: string
          from_year_end: boolean
          indefinite: boolean
          period_months: number | null
          start_basis: string
          updated_at: string
          updated_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          doc_type: string
          from_year_end?: boolean
          indefinite: boolean
          period_months?: number | null
          start_basis: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          active?: boolean
          doc_type?: string
          from_year_end?: boolean
          indefinite?: boolean
          period_months?: number | null
          start_basis?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: []
      }
      accounting_document_targets: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          document_id: string
          end_reason: string | null
          ended_at: string | null
          ended_by: string | null
          id: string
          month: string | null
          target_id: string
          target_kind: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          document_id: string
          end_reason?: string | null
          ended_at?: string | null
          ended_by?: string | null
          id?: string
          month?: string | null
          target_id: string
          target_kind: string
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          document_id?: string
          end_reason?: string | null
          ended_at?: string | null
          ended_by?: string | null
          id?: string
          month?: string | null
          target_id?: string
          target_kind?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounting_document_targets_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "accounting_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_document_tickets: {
        Row: {
          created_at: string
          document_id: string
          expires_at: string
          token_hash: string
          used_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          document_id: string
          expires_at: string
          token_hash: string
          used_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          document_id?: string
          expires_at?: string
          token_hash?: string
          used_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounting_document_tickets_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "accounting_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_document_uploads: {
        Row: {
          assembled_at: string | null
          assembling_at: string | null
          cancel_at: string | null
          cancel_by: string | null
          cancel_state: string | null
          document_id: string
          part_count: number
          part_size: number
          restarts: number
          started_at: string
          started_by: string
          upload_id: string
        }
        ComputedFields: never
        Insert: {
          assembled_at?: string | null
          assembling_at?: string | null
          cancel_at?: string | null
          cancel_by?: string | null
          cancel_state?: string | null
          document_id: string
          part_count: number
          part_size: number
          restarts?: number
          started_at?: string
          started_by: string
          upload_id: string
        }
        Update: {
          assembled_at?: string | null
          assembling_at?: string | null
          cancel_at?: string | null
          cancel_by?: string | null
          cancel_state?: string | null
          document_id?: string
          part_count?: number
          part_size?: number
          restarts?: number
          started_at?: string
          started_by?: string
          upload_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounting_document_uploads_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: true
            referencedRelation: "accounting_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_documents: {
        Row: {
          amount: number | null
          archived_at: string | null
          archived_by: string | null
          client_key: string
          created_at: string
          created_by: string
          currency: string | null
          deleted_at: string | null
          deletion_state: string | null
          doc_number: string | null
          doc_type: string
          document_date: string | null
          file_ext: string
          id: string
          issuer: string | null
          note: string | null
          object_key: string
          original_filename: string
          period_end: string | null
          period_start: string | null
          replace_applied_at: string | null
          replace_moves: Json | null
          replace_reason: string | null
          replaces_id: string | null
          retention_basis: Json | null
          retention_configured: boolean
          retention_fixed_at: string | null
          retention_indefinite: boolean
          retention_until: string | null
          scan_at: string | null
          scan_attempts: number
          scan_detail: string | null
          scan_engine: string | null
          scan_started_at: string | null
          scan_state: string
          scan_token: string | null
          sha256: string
          size_bytes: number
          source_id: string | null
          state: string
          state_reason: string | null
          stored_at: string | null
          title: string
          updated_at: string
          updated_by: string | null
          version: number
          accounting_document_deletion_block: string | null
          accounting_document_retention_calc: Json | null
          accounting_document_retention_effective: Json | null
          accounting_document_row: Json | null
        }
        ComputedFields:
          | "accounting_document_deletion_block"
          | "accounting_document_retention_calc"
          | "accounting_document_retention_effective"
          | "accounting_document_row"
        Insert: {
          amount?: number | null
          archived_at?: string | null
          archived_by?: string | null
          client_key: string
          created_at?: string
          created_by: string
          currency?: string | null
          deleted_at?: string | null
          deletion_state?: string | null
          doc_number?: string | null
          doc_type: string
          document_date?: string | null
          file_ext: string
          id?: string
          issuer?: string | null
          note?: string | null
          object_key: string
          original_filename: string
          period_end?: string | null
          period_start?: string | null
          replace_applied_at?: string | null
          replace_moves?: Json | null
          replace_reason?: string | null
          replaces_id?: string | null
          retention_basis?: Json | null
          retention_configured?: boolean
          retention_fixed_at?: string | null
          retention_indefinite?: boolean
          retention_until?: string | null
          scan_at?: string | null
          scan_attempts?: number
          scan_detail?: string | null
          scan_engine?: string | null
          scan_started_at?: string | null
          scan_state?: string
          scan_token?: string | null
          sha256: string
          size_bytes: number
          source_id?: string | null
          state?: string
          state_reason?: string | null
          stored_at?: string | null
          title: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          amount?: number | null
          archived_at?: string | null
          archived_by?: string | null
          client_key?: string
          created_at?: string
          created_by?: string
          currency?: string | null
          deleted_at?: string | null
          deletion_state?: string | null
          doc_number?: string | null
          doc_type?: string
          document_date?: string | null
          file_ext?: string
          id?: string
          issuer?: string | null
          note?: string | null
          object_key?: string
          original_filename?: string
          period_end?: string | null
          period_start?: string | null
          replace_applied_at?: string | null
          replace_moves?: Json | null
          replace_reason?: string | null
          replaces_id?: string | null
          retention_basis?: Json | null
          retention_configured?: boolean
          retention_fixed_at?: string | null
          retention_indefinite?: boolean
          retention_until?: string | null
          scan_at?: string | null
          scan_attempts?: number
          scan_detail?: string | null
          scan_engine?: string | null
          scan_started_at?: string | null
          scan_state?: string
          scan_token?: string | null
          sha256?: string
          size_bytes?: number
          source_id?: string | null
          state?: string
          state_reason?: string | null
          stored_at?: string | null
          title?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "accounting_documents_replaces_id_fkey"
            columns: ["replaces_id"]
            isOneToOne: false
            referencedRelation: "accounting_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounting_documents_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "accounting_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_payment_deadlines: {
        Row: {
          created_at: string
          created_by: string | null
          due_date: string | null
          id: number
          reason: string | null
          record_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          due_date?: string | null
          id?: never
          reason?: string | null
          record_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          due_date?: string | null
          id?: never
          reason?: string | null
          record_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounting_payment_deadlines_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: false
            referencedRelation: "accounting_records"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_period_totals: {
        Row: {
          amount: number | null
          category_id: string | null
          confirmed: boolean
          converted_count: number
          credits: number | null
          currency: string | null
          department_id: string | null
          granularity: string
          id: string
          nature: string
          period_start: string
          records_count: number
          reporting_amount: number | null
          source_id: string | null
          tax_amount: number | null
          tax_count: number
          time_zone: string
          unknown_count: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          category_id?: string | null
          confirmed?: boolean
          converted_count?: number
          credits?: number | null
          currency?: string | null
          department_id?: string | null
          granularity: string
          id?: string
          nature: string
          period_start: string
          records_count?: number
          reporting_amount?: number | null
          source_id?: string | null
          tax_amount?: number | null
          tax_count?: number
          time_zone: string
          unknown_count?: number
          updated_at?: string
        }
        Update: {
          amount?: number | null
          category_id?: string | null
          confirmed?: boolean
          converted_count?: number
          credits?: number | null
          currency?: string | null
          department_id?: string | null
          granularity?: string
          id?: string
          nature?: string
          period_start?: string
          records_count?: number
          reporting_amount?: number | null
          source_id?: string | null
          tax_amount?: number | null
          tax_count?: number
          time_zone?: string
          unknown_count?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounting_period_totals_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "accounting_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounting_period_totals_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "accounting_departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounting_period_totals_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "accounting_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_process_scheduler: {
        Row: {
          calls: number
          id: boolean
          last_call_at: string | null
        }
        ComputedFields: never
        Insert: {
          calls?: number
          id?: boolean
          last_call_at?: string | null
        }
        Update: {
          calls?: number
          id?: boolean
          last_call_at?: string | null
        }
        Relationships: []
      }
      accounting_processes: {
        Row: {
          enabled: boolean
          interval_minutes: number | null
          key: string
          last_attempt_at: string | null
          last_error: string | null
          last_error_at: string | null
          last_finished_at: string | null
          last_note: string | null
          last_result: string | null
          last_success_at: string | null
          lease_token: string | null
          lease_until: string | null
          updated_at: string
          updated_by: string | null
          version: number
          accounting_process_json: Json | null
        }
        ComputedFields: "accounting_process_json"
        Insert: {
          enabled?: boolean
          interval_minutes?: number | null
          key: string
          last_attempt_at?: string | null
          last_error?: string | null
          last_error_at?: string | null
          last_finished_at?: string | null
          last_note?: string | null
          last_result?: string | null
          last_success_at?: string | null
          lease_token?: string | null
          lease_until?: string | null
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          enabled?: boolean
          interval_minutes?: number | null
          key?: string
          last_attempt_at?: string | null
          last_error?: string | null
          last_error_at?: string | null
          last_finished_at?: string | null
          last_note?: string | null
          last_result?: string | null
          last_success_at?: string | null
          lease_token?: string | null
          lease_until?: string | null
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: []
      }
      accounting_provider_classes: {
        Row: {
          account_id: string
          category_id: string | null
          created_at: string
          created_by: string | null
          department_id: string | null
          effective_from: string
          id: string
          reason: string | null
        }
        ComputedFields: never
        Insert: {
          account_id: string
          category_id?: string | null
          created_at?: string
          created_by?: string | null
          department_id?: string | null
          effective_from: string
          id?: string
          reason?: string | null
        }
        Update: {
          account_id?: string
          category_id?: string | null
          created_at?: string
          created_by?: string | null
          department_id?: string | null
          effective_from?: string
          id?: string
          reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "accounting_provider_classes_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "provider_finance_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounting_provider_classes_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "accounting_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounting_provider_classes_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "accounting_departments"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_provider_days: {
        Row: {
          account_id: string
          currency: string
          day: string
          estimated_ops: number | null
          ops_count: number
          other_ops: number
          reported_ops: number | null
          time_zone: string
          unknown_ops: number
        }
        ComputedFields: never
        Insert: {
          account_id: string
          currency: string
          day: string
          estimated_ops?: number | null
          ops_count?: number
          other_ops?: number
          reported_ops?: number | null
          time_zone: string
          unknown_ops?: number
        }
        Update: {
          account_id?: string
          currency?: string
          day?: string
          estimated_ops?: number | null
          ops_count?: number
          other_ops?: number
          reported_ops?: number | null
          time_zone?: string
          unknown_ops?: number
        }
        Relationships: [
          {
            foreignKeyName: "accounting_provider_days_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "provider_finance_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_provider_months: {
        Row: {
          account_id: string
          computed_at: string
          computed_by: string | null
          currency: string
          days_at: string | null
          estimated_ops: number | null
          month: string
          ops_count: number
          other_ops: number
          reported_ops: number | null
          summaries: number | null
          summaries_count: number
          summaries_other: number
          time_zone: string
          unknown_ops: number
        }
        ComputedFields: never
        Insert: {
          account_id: string
          computed_at?: string
          computed_by?: string | null
          currency: string
          days_at?: string | null
          estimated_ops?: number | null
          month: string
          ops_count?: number
          other_ops?: number
          reported_ops?: number | null
          summaries?: number | null
          summaries_count?: number
          summaries_other?: number
          time_zone: string
          unknown_ops?: number
        }
        Update: {
          account_id?: string
          computed_at?: string
          computed_by?: string | null
          currency?: string
          days_at?: string | null
          estimated_ops?: number | null
          month?: string
          ops_count?: number
          other_ops?: number
          reported_ops?: number | null
          summaries?: number | null
          summaries_count?: number
          summaries_other?: number
          time_zone?: string
          unknown_ops?: number
        }
        Relationships: [
          {
            foreignKeyName: "accounting_provider_months_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "provider_finance_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_provider_requirements: {
        Row: {
          account_id: string
          statement: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          account_id: string
          statement: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          account_id?: string
          statement?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "accounting_provider_requirements_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "provider_finance_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_record_conversions: {
        Row: {
          created_at: string
          created_by: string | null
          exchange_rate: number | null
          id: string
          is_void: boolean
          rate_date: string | null
          rate_source: string | null
          reason: string | null
          record_id: string
          reporting_amount: number | null
          reporting_currency: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          exchange_rate?: number | null
          id?: string
          is_void?: boolean
          rate_date?: string | null
          rate_source?: string | null
          reason?: string | null
          record_id: string
          reporting_amount?: number | null
          reporting_currency?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          exchange_rate?: number | null
          id?: string
          is_void?: boolean
          rate_date?: string | null
          rate_source?: string | null
          reason?: string | null
          record_id?: string
          reporting_amount?: number | null
          reporting_currency?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "accounting_record_conversions_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: false
            referencedRelation: "accounting_records"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_record_documents: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          document_id: string
          end_reason: string | null
          ended_at: string | null
          ended_by: string | null
          record_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          document_id: string
          end_reason?: string | null
          ended_at?: string | null
          ended_by?: string | null
          record_id: string
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          document_id?: string
          end_reason?: string | null
          ended_at?: string | null
          ended_by?: string | null
          record_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounting_record_documents_document_fk"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "accounting_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounting_record_documents_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: false
            referencedRelation: "accounting_records"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_records: {
        Row: {
          amount: number | null
          category_id: string | null
          confirmation: string
          corrects_id: string | null
          created_at: string
          created_by: string | null
          credits: number | null
          currency: string | null
          customer_id: string | null
          department_id: string | null
          document_date: string | null
          exchange_rate: number | null
          exchange_rate_date: string | null
          exchange_rate_source: string | null
          id: string
          import_key: string | null
          is_void: boolean
          nature: string
          note: string | null
          occurred_at: string
          origin: string
          period_end: string | null
          period_start: string | null
          reason: string | null
          relates_to: string | null
          reporting_amount: number | null
          reporting_currency: string | null
          source_id: string | null
          source_ref: string | null
          tax_amount: number | null
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          category_id?: string | null
          confirmation: string
          corrects_id?: string | null
          created_at?: string
          created_by?: string | null
          credits?: number | null
          currency?: string | null
          customer_id?: string | null
          department_id?: string | null
          document_date?: string | null
          exchange_rate?: number | null
          exchange_rate_date?: string | null
          exchange_rate_source?: string | null
          id?: string
          import_key?: string | null
          is_void?: boolean
          nature: string
          note?: string | null
          occurred_at: string
          origin: string
          period_end?: string | null
          period_start?: string | null
          reason?: string | null
          relates_to?: string | null
          reporting_amount?: number | null
          reporting_currency?: string | null
          source_id?: string | null
          source_ref?: string | null
          tax_amount?: number | null
        }
        Update: {
          amount?: number | null
          category_id?: string | null
          confirmation?: string
          corrects_id?: string | null
          created_at?: string
          created_by?: string | null
          credits?: number | null
          currency?: string | null
          customer_id?: string | null
          department_id?: string | null
          document_date?: string | null
          exchange_rate?: number | null
          exchange_rate_date?: string | null
          exchange_rate_source?: string | null
          id?: string
          import_key?: string | null
          is_void?: boolean
          nature?: string
          note?: string | null
          occurred_at?: string
          origin?: string
          period_end?: string | null
          period_start?: string | null
          reason?: string | null
          relates_to?: string | null
          reporting_amount?: number | null
          reporting_currency?: string | null
          source_id?: string | null
          source_ref?: string | null
          tax_amount?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "accounting_records_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "accounting_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounting_records_corrects_id_fkey"
            columns: ["corrects_id"]
            isOneToOne: false
            referencedRelation: "accounting_records"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounting_records_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "accounting_departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounting_records_relates_to_fkey"
            columns: ["relates_to"]
            isOneToOne: false
            referencedRelation: "accounting_records"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounting_records_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "accounting_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_settings: {
        Row: {
          antivirus_enabled: boolean
          document_limit_mb: number | null
          document_max_mb: number
          fiscal_year_start_month: number | null
          id: boolean
          imports_enabled: boolean
          reporting_currency: string
          tax: NonNullable<Json>
          time_zone: string
          updated_at: string
          updated_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          antivirus_enabled?: boolean
          document_limit_mb?: number | null
          document_max_mb?: number
          fiscal_year_start_month?: number | null
          id?: boolean
          imports_enabled?: boolean
          reporting_currency?: string
          tax?: NonNullable<Json>
          time_zone?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          antivirus_enabled?: boolean
          document_limit_mb?: number | null
          document_max_mb?: number
          fiscal_year_start_month?: number | null
          id?: boolean
          imports_enabled?: boolean
          reporting_currency?: string
          tax?: NonNullable<Json>
          time_zone?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: []
      }
      accounting_sources: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          deactivated_at: string | null
          external_ref: string | null
          id: string
          import_cursor: Json | null
          import_mode: string
          name: string
          provider_account_id: string | null
          source_type: string
          updated_at: string
          updated_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          deactivated_at?: string | null
          external_ref?: string | null
          id?: string
          import_cursor?: Json | null
          import_mode?: string
          name: string
          provider_account_id?: string | null
          source_type: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          deactivated_at?: string | null
          external_ref?: string | null
          id?: string
          import_cursor?: Json | null
          import_mode?: string
          name?: string
          provider_account_id?: string | null
          source_type?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "accounting_sources_provider_account_id_fkey"
            columns: ["provider_account_id"]
            isOneToOne: false
            referencedRelation: "provider_finance_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_totals_state: {
        Row: {
          completed_at: string | null
          cursor_created_at: string | null
          cursor_id: string | null
          phase: string
          started_at: string
          time_zone: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          cursor_created_at?: string | null
          cursor_id?: string | null
          phase?: string
          started_at?: string
          time_zone: string
        }
        Update: {
          completed_at?: string | null
          cursor_created_at?: string | null
          cursor_id?: string | null
          phase?: string
          started_at?: string
          time_zone?: string
        }
        Relationships: []
      }
      admin_audit_log: {
        Row: {
          action: string
          actor_user_id: string | null
          created_at: string
          entity_id: string | null
          entity_type: string
          id: string
          new_data: Json | null
          previous_data: Json | null
          request_metadata: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_user_id?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type: string
          id?: string
          new_data?: Json | null
          previous_data?: Json | null
          request_metadata?: NonNullable<Json>
        }
        Update: {
          action?: string
          actor_user_id?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string
          id?: string
          new_data?: Json | null
          previous_data?: Json | null
          request_metadata?: NonNullable<Json>
        }
        Relationships: []
      }
      admin_music_drafts: {
        Row: {
          bucket: string
          category: string
          created_at: string
          created_by: string | null
          discarded_at: string | null
          distribution_rights_confirmed_at: string | null
          duration_seconds: number
          id: string
          kind: string
          language: string | null
          lyrics: string | null
          music_operation_id: string | null
          path: string
          prompt: string
          published_track_id: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bucket: string
          category?: string
          created_at?: string
          created_by?: string | null
          discarded_at?: string | null
          distribution_rights_confirmed_at?: string | null
          duration_seconds?: number
          id?: string
          kind?: string
          language?: string | null
          lyrics?: string | null
          music_operation_id?: string | null
          path: string
          prompt?: string
          published_track_id?: string | null
          title?: string
          updated_at?: string
        }
        Update: {
          bucket?: string
          category?: string
          created_at?: string
          created_by?: string | null
          discarded_at?: string | null
          distribution_rights_confirmed_at?: string | null
          duration_seconds?: number
          id?: string
          kind?: string
          language?: string | null
          lyrics?: string | null
          music_operation_id?: string | null
          path?: string
          prompt?: string
          published_track_id?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "admin_music_drafts_music_operation_id_fkey"
            columns: ["music_operation_id"]
            isOneToOne: false
            referencedRelation: "music_generation_operations"
            referencedColumns: ["id"]
          },
        ]
      }
      admin_permissions: {
        Row: {
          granted_at: string
          granted_by: string | null
          permission: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          granted_at?: string
          granted_by?: string | null
          permission: string
          user_id: string
        }
        Update: {
          granted_at?: string
          granted_by?: string | null
          permission?: string
          user_id?: string
        }
        Relationships: []
      }
      announcement_ticker_messages: {
        Row: {
          category: string
          content_revision: number
          created_at: string
          created_by: string | null
          ends_at: string | null
          id: string
          link_path: string | null
          publication: string
          published_link_path: string | null
          published_texts: Json | null
          schedule_timezone: string | null
          search_text: string | null
          starts_at: string | null
          texts: NonNullable<Json>
          title: string
          translation_meta: NonNullable<Json>
          translation_started_at: string | null
          updated_at: string
          updated_by: string | null
          was_published: boolean
        }
        ComputedFields: never
        Insert: {
          category?: string
          content_revision?: number
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          link_path?: string | null
          publication?: string
          published_link_path?: string | null
          published_texts?: Json | null
          schedule_timezone?: string | null
          search_text?: never
          starts_at?: string | null
          texts?: NonNullable<Json>
          title: string
          translation_meta?: NonNullable<Json>
          translation_started_at?: string | null
          updated_at?: string
          updated_by?: string | null
          was_published?: boolean
        }
        Update: {
          category?: string
          content_revision?: number
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          link_path?: string | null
          publication?: string
          published_link_path?: string | null
          published_texts?: Json | null
          schedule_timezone?: string | null
          search_text?: never
          starts_at?: string | null
          texts?: NonNullable<Json>
          title?: string
          translation_meta?: NonNullable<Json>
          translation_started_at?: string | null
          updated_at?: string
          updated_by?: string | null
          was_published?: boolean
        }
        Relationships: []
      }
      announcement_ticker_settings: {
        Row: {
          allow_dismiss: boolean
          background_color: string
          enabled: boolean
          fallback_language: string
          height: string
          icon: string
          id: boolean
          show_cabinet: boolean
          show_public: boolean
          show_results: boolean
          spacing: string
          speed: string
          text_color: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          allow_dismiss?: boolean
          background_color?: string
          enabled?: boolean
          fallback_language?: string
          height?: string
          icon?: string
          id?: boolean
          show_cabinet?: boolean
          show_public?: boolean
          show_results?: boolean
          spacing?: string
          speed?: string
          text_color?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          allow_dismiss?: boolean
          background_color?: string
          enabled?: boolean
          fallback_language?: string
          height?: string
          icon?: string
          id?: boolean
          show_cabinet?: boolean
          show_public?: boolean
          show_results?: boolean
          spacing?: string
          speed?: string
          text_color?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          created_at: string
          key: string
          updated_at: string
          updated_by: string | null
          value: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          key: string
          updated_at?: string
          updated_by?: string | null
          value?: NonNullable<Json>
        }
        Update: {
          created_at?: string
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: NonNullable<Json>
        }
        Relationships: []
      }
      card_purge_dispatch_config: {
        Row: {
          enabled: boolean
          id: boolean
          secret: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          id?: boolean
          secret?: string
          updated_at?: string
        }
        Update: {
          enabled?: boolean
          id?: boolean
          secret?: string
          updated_at?: string
        }
        Relationships: []
      }
      card_variant_additional_occasions: {
        Row: {
          card_variant_id: string
          occasion_id: string
        }
        ComputedFields: never
        Insert: {
          card_variant_id: string
          occasion_id: string
        }
        Update: {
          card_variant_id?: string
          occasion_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_variant_additional_occasions_card_variant_id_fkey"
            columns: ["card_variant_id"]
            isOneToOne: false
            referencedRelation: "catalog_card_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_variant_additional_occasions_occasion_id_fkey"
            columns: ["occasion_id"]
            isOneToOne: false
            referencedRelation: "catalog_occasions"
            referencedColumns: ["id"]
          },
        ]
      }
      card_variant_categories: {
        Row: {
          card_variant_id: string
          category_id: string
        }
        ComputedFields: never
        Insert: {
          card_variant_id: string
          category_id: string
        }
        Update: {
          card_variant_id?: string
          category_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_variant_categories_card_variant_id_fkey"
            columns: ["card_variant_id"]
            isOneToOne: false
            referencedRelation: "catalog_card_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_variant_categories_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "catalog_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      card_variant_recipients: {
        Row: {
          card_variant_id: string
          recipient_id: string
        }
        ComputedFields: never
        Insert: {
          card_variant_id: string
          recipient_id: string
        }
        Update: {
          card_variant_id?: string
          recipient_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_variant_recipients_card_variant_id_fkey"
            columns: ["card_variant_id"]
            isOneToOne: false
            referencedRelation: "catalog_card_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_variant_recipients_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "catalog_recipients"
            referencedColumns: ["id"]
          },
        ]
      }
      card_variant_seasons: {
        Row: {
          card_variant_id: string
          season_id: string
        }
        ComputedFields: never
        Insert: {
          card_variant_id: string
          season_id: string
        }
        Update: {
          card_variant_id?: string
          season_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_variant_seasons_card_variant_id_fkey"
            columns: ["card_variant_id"]
            isOneToOne: false
            referencedRelation: "catalog_card_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_variant_seasons_season_id_fkey"
            columns: ["season_id"]
            isOneToOne: false
            referencedRelation: "catalog_seasons"
            referencedColumns: ["id"]
          },
        ]
      }
      card_variant_tags: {
        Row: {
          card_variant_id: string
          tag_id: string
        }
        ComputedFields: never
        Insert: {
          card_variant_id: string
          tag_id: string
        }
        Update: {
          card_variant_id?: string
          tag_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_variant_tags_card_variant_id_fkey"
            columns: ["card_variant_id"]
            isOneToOne: false
            referencedRelation: "catalog_card_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_variant_tags_tag_id_fkey"
            columns: ["tag_id"]
            isOneToOne: false
            referencedRelation: "catalog_tags"
            referencedColumns: ["id"]
          },
        ]
      }
      card_variant_themes: {
        Row: {
          card_variant_id: string
          theme_id: string
        }
        ComputedFields: never
        Insert: {
          card_variant_id: string
          theme_id: string
        }
        Update: {
          card_variant_id?: string
          theme_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_variant_themes_card_variant_id_fkey"
            columns: ["card_variant_id"]
            isOneToOne: false
            referencedRelation: "catalog_card_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_variant_themes_theme_id_fkey"
            columns: ["theme_id"]
            isOneToOne: false
            referencedRelation: "catalog_themes"
            referencedColumns: ["id"]
          },
        ]
      }
      card_variant_visual_objects: {
        Row: {
          card_variant_id: string
          visual_object_id: string
        }
        ComputedFields: never
        Insert: {
          card_variant_id: string
          visual_object_id: string
        }
        Update: {
          card_variant_id?: string
          visual_object_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_variant_visual_objects_card_variant_id_fkey"
            columns: ["card_variant_id"]
            isOneToOne: false
            referencedRelation: "catalog_card_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_variant_visual_objects_visual_object_id_fkey"
            columns: ["visual_object_id"]
            isOneToOne: false
            referencedRelation: "catalog_visual_objects"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_age_group_translations: {
        Row: {
          age_group_id: string
          created_at: string
          id: string
          language_code: string
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          age_group_id: string
          created_at?: string
          id?: string
          language_code: string
          name: string
          updated_at?: string
        }
        Update: {
          age_group_id?: string
          created_at?: string
          id?: string
          language_code?: string
          name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_age_group_translations_age_group_id_fkey"
            columns: ["age_group_id"]
            isOneToOne: false
            referencedRelation: "catalog_age_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_age_group_translations_language_code_fkey"
            columns: ["language_code"]
            isOneToOne: false
            referencedRelation: "languages"
            referencedColumns: ["code"]
          },
        ]
      }
      catalog_age_groups: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          slug: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      catalog_backgrounds: {
        Row: {
          created_at: string
          created_by: string | null
          deleted_at: string | null
          height: number | null
          id: string
          internal_name: string
          internal_notes: string | null
          is_archived: boolean
          is_hidden: boolean
          metadata: NonNullable<Json>
          orientation: Database["public"]["Enums"]["orientation"]
          primary_media_asset_id: string | null
          status: Database["public"]["Enums"]["background_status"]
          thumbnail_media_asset_id: string | null
          updated_at: string
          updated_by: string | null
          width: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          height?: number | null
          id?: string
          internal_name: string
          internal_notes?: string | null
          is_archived?: boolean
          is_hidden?: boolean
          metadata?: NonNullable<Json>
          orientation?: Database["public"]["Enums"]["orientation"]
          primary_media_asset_id?: string | null
          status?: Database["public"]["Enums"]["background_status"]
          thumbnail_media_asset_id?: string | null
          updated_at?: string
          updated_by?: string | null
          width?: number | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          height?: number | null
          id?: string
          internal_name?: string
          internal_notes?: string | null
          is_archived?: boolean
          is_hidden?: boolean
          metadata?: NonNullable<Json>
          orientation?: Database["public"]["Enums"]["orientation"]
          primary_media_asset_id?: string | null
          status?: Database["public"]["Enums"]["background_status"]
          thumbnail_media_asset_id?: string | null
          updated_at?: string
          updated_by?: string | null
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "catalog_backgrounds_primary_media_asset_id_fkey"
            columns: ["primary_media_asset_id"]
            isOneToOne: false
            referencedRelation: "media_assets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_backgrounds_thumbnail_media_asset_id_fkey"
            columns: ["thumbnail_media_asset_id"]
            isOneToOne: false
            referencedRelation: "media_assets"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_card_translations: {
        Row: {
          alt_text: string | null
          approved_by: string | null
          card_variant_id: string
          created_at: string
          description: string | null
          greeting_text: string | null
          id: string
          language_code: string
          search_keywords: string[]
          seo_description: string | null
          seo_title: string | null
          slug: string | null
          title: string | null
          translated_by: string | null
          translation_status: Database["public"]["Enums"]["translation_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          alt_text?: string | null
          approved_by?: string | null
          card_variant_id: string
          created_at?: string
          description?: string | null
          greeting_text?: string | null
          id?: string
          language_code: string
          search_keywords?: string[]
          seo_description?: string | null
          seo_title?: string | null
          slug?: string | null
          title?: string | null
          translated_by?: string | null
          translation_status?: Database["public"]["Enums"]["translation_status"]
          updated_at?: string
        }
        Update: {
          alt_text?: string | null
          approved_by?: string | null
          card_variant_id?: string
          created_at?: string
          description?: string | null
          greeting_text?: string | null
          id?: string
          language_code?: string
          search_keywords?: string[]
          seo_description?: string | null
          seo_title?: string | null
          slug?: string | null
          title?: string | null
          translated_by?: string | null
          translation_status?: Database["public"]["Enums"]["translation_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_card_translations_card_variant_id_fkey"
            columns: ["card_variant_id"]
            isOneToOne: false
            referencedRelation: "catalog_card_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_card_translations_language_code_fkey"
            columns: ["language_code"]
            isOneToOne: false
            referencedRelation: "languages"
            referencedColumns: ["code"]
          },
        ]
      }
      catalog_card_variants: {
        Row: {
          age_group_id: string | null
          allow_downloading: boolean
          allow_sharing: boolean
          background_id: string
          created_at: string
          created_by: string | null
          deleted_at: string | null
          display_order: number
          id: string
          internal_name: string
          internal_notes: string | null
          is_archived: boolean
          is_hidden: boolean
          is_new: boolean
          is_popular: boolean
          is_recommended: boolean
          metadata: NonNullable<Json>
          mood_id: string | null
          orientation: Database["public"]["Enums"]["orientation"]
          primary_occasion_id: string | null
          publication_date: string | null
          search_keywords: string[]
          status: Database["public"]["Enums"]["variant_status"]
          style_id: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          age_group_id?: string | null
          allow_downloading?: boolean
          allow_sharing?: boolean
          background_id: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          display_order?: number
          id?: string
          internal_name: string
          internal_notes?: string | null
          is_archived?: boolean
          is_hidden?: boolean
          is_new?: boolean
          is_popular?: boolean
          is_recommended?: boolean
          metadata?: NonNullable<Json>
          mood_id?: string | null
          orientation?: Database["public"]["Enums"]["orientation"]
          primary_occasion_id?: string | null
          publication_date?: string | null
          search_keywords?: string[]
          status?: Database["public"]["Enums"]["variant_status"]
          style_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          age_group_id?: string | null
          allow_downloading?: boolean
          allow_sharing?: boolean
          background_id?: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          display_order?: number
          id?: string
          internal_name?: string
          internal_notes?: string | null
          is_archived?: boolean
          is_hidden?: boolean
          is_new?: boolean
          is_popular?: boolean
          is_recommended?: boolean
          metadata?: NonNullable<Json>
          mood_id?: string | null
          orientation?: Database["public"]["Enums"]["orientation"]
          primary_occasion_id?: string | null
          publication_date?: string | null
          search_keywords?: string[]
          status?: Database["public"]["Enums"]["variant_status"]
          style_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "catalog_card_variants_age_group_id_fkey"
            columns: ["age_group_id"]
            isOneToOne: false
            referencedRelation: "catalog_age_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_card_variants_background_id_fkey"
            columns: ["background_id"]
            isOneToOne: false
            referencedRelation: "catalog_backgrounds"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_card_variants_mood_id_fkey"
            columns: ["mood_id"]
            isOneToOne: false
            referencedRelation: "catalog_moods"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_card_variants_primary_occasion_id_fkey"
            columns: ["primary_occasion_id"]
            isOneToOne: false
            referencedRelation: "catalog_occasions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_card_variants_style_id_fkey"
            columns: ["style_id"]
            isOneToOne: false
            referencedRelation: "catalog_styles"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_categories: {
        Row: {
          created_at: string
          icon: string | null
          id: string
          is_active: boolean
          is_public_group: boolean
          parent_id: string | null
          slug: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          icon?: string | null
          id?: string
          is_active?: boolean
          is_public_group?: boolean
          parent_id?: string | null
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          icon?: string | null
          id?: string
          is_active?: boolean
          is_public_group?: boolean
          parent_id?: string | null
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_categories_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "catalog_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_category_translations: {
        Row: {
          category_id: string
          created_at: string
          description: string | null
          id: string
          language_code: string
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category_id: string
          created_at?: string
          description?: string | null
          id?: string
          language_code: string
          name: string
          updated_at?: string
        }
        Update: {
          category_id?: string
          created_at?: string
          description?: string | null
          id?: string
          language_code?: string
          name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_category_translations_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "catalog_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_category_translations_language_code_fkey"
            columns: ["language_code"]
            isOneToOne: false
            referencedRelation: "languages"
            referencedColumns: ["code"]
          },
        ]
      }
      catalog_delivery_settings: {
        Row: {
          mode: string
          scope: string
          version: number
        }
        ComputedFields: never
        Insert: {
          mode?: string
          scope: string
          version?: number
        }
        Update: {
          mode?: string
          scope?: string
          version?: number
        }
        Relationships: []
      }
      catalog_editable_templates: {
        Row: {
          allow_downloading: boolean
          allow_sharing: boolean
          category_id: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          display_order: number
          id: string
          image_content_type: string | null
          image_file_name: string | null
          image_file_size: number | null
          image_height: number | null
          image_path: string | null
          image_width: number | null
          names: NonNullable<Json>
          source_language: string
          status: string
          thumb_file_size: number | null
          thumb_height: number | null
          thumb_path: string | null
          thumb_width: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          allow_downloading?: boolean
          allow_sharing?: boolean
          category_id?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          display_order?: number
          id?: string
          image_content_type?: string | null
          image_file_name?: string | null
          image_file_size?: number | null
          image_height?: number | null
          image_path?: string | null
          image_width?: number | null
          names?: NonNullable<Json>
          source_language?: string
          status?: string
          thumb_file_size?: number | null
          thumb_height?: number | null
          thumb_path?: string | null
          thumb_width?: number | null
          updated_at?: string
        }
        Update: {
          allow_downloading?: boolean
          allow_sharing?: boolean
          category_id?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          display_order?: number
          id?: string
          image_content_type?: string | null
          image_file_name?: string | null
          image_file_size?: number | null
          image_height?: number | null
          image_path?: string | null
          image_width?: number | null
          names?: NonNullable<Json>
          source_language?: string
          status?: string
          thumb_file_size?: number | null
          thumb_height?: number | null
          thumb_path?: string | null
          thumb_width?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_editable_templates_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "catalog_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_mood_translations: {
        Row: {
          created_at: string
          id: string
          language_code: string
          mood_id: string
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          language_code: string
          mood_id: string
          name: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          language_code?: string
          mood_id?: string
          name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_mood_translations_language_code_fkey"
            columns: ["language_code"]
            isOneToOne: false
            referencedRelation: "languages"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "catalog_mood_translations_mood_id_fkey"
            columns: ["mood_id"]
            isOneToOne: false
            referencedRelation: "catalog_moods"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_moods: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          slug: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      catalog_occasion_translations: {
        Row: {
          created_at: string
          description: string | null
          id: string
          language_code: string
          name: string
          occasion_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          language_code: string
          name: string
          occasion_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          language_code?: string
          name?: string
          occasion_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_occasion_translations_language_code_fkey"
            columns: ["language_code"]
            isOneToOne: false
            referencedRelation: "languages"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "catalog_occasion_translations_occasion_id_fkey"
            columns: ["occasion_id"]
            isOneToOne: false
            referencedRelation: "catalog_occasions"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_occasions: {
        Row: {
          created_at: string
          icon: string | null
          id: string
          is_active: boolean
          public_visible: boolean
          slug: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          icon?: string | null
          id?: string
          is_active?: boolean
          public_visible?: boolean
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          icon?: string | null
          id?: string
          is_active?: boolean
          public_visible?: boolean
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      catalog_public_group_occasions: {
        Row: {
          category_id: string
          occasion_id: string
        }
        ComputedFields: never
        Insert: {
          category_id: string
          occasion_id: string
        }
        Update: {
          category_id?: string
          occasion_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_public_group_occasions_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "catalog_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_public_group_occasions_occasion_id_fkey"
            columns: ["occasion_id"]
            isOneToOne: false
            referencedRelation: "catalog_occasions"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_recipient_translations: {
        Row: {
          created_at: string
          description: string | null
          id: string
          language_code: string
          name: string
          recipient_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          language_code: string
          name: string
          recipient_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          language_code?: string
          name?: string
          recipient_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_recipient_translations_language_code_fkey"
            columns: ["language_code"]
            isOneToOne: false
            referencedRelation: "languages"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "catalog_recipient_translations_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "catalog_recipients"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_recipients: {
        Row: {
          created_at: string
          icon: string | null
          id: string
          is_active: boolean
          slug: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          icon?: string | null
          id?: string
          is_active?: boolean
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          icon?: string | null
          id?: string
          is_active?: boolean
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      catalog_season_translations: {
        Row: {
          created_at: string
          id: string
          language_code: string
          name: string
          season_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          language_code: string
          name: string
          season_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          language_code?: string
          name?: string
          season_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_season_translations_language_code_fkey"
            columns: ["language_code"]
            isOneToOne: false
            referencedRelation: "languages"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "catalog_season_translations_season_id_fkey"
            columns: ["season_id"]
            isOneToOne: false
            referencedRelation: "catalog_seasons"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_seasons: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          slug: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      catalog_style_translations: {
        Row: {
          created_at: string
          id: string
          language_code: string
          name: string
          style_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          language_code: string
          name: string
          style_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          language_code?: string
          name?: string
          style_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_style_translations_language_code_fkey"
            columns: ["language_code"]
            isOneToOne: false
            referencedRelation: "languages"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "catalog_style_translations_style_id_fkey"
            columns: ["style_id"]
            isOneToOne: false
            referencedRelation: "catalog_styles"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_styles: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          slug: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      catalog_tag_translations: {
        Row: {
          created_at: string
          id: string
          language_code: string
          name: string
          tag_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          language_code: string
          name: string
          tag_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          language_code?: string
          name?: string
          tag_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_tag_translations_language_code_fkey"
            columns: ["language_code"]
            isOneToOne: false
            referencedRelation: "languages"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "catalog_tag_translations_tag_id_fkey"
            columns: ["tag_id"]
            isOneToOne: false
            referencedRelation: "catalog_tags"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_tags: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          slug: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      catalog_template_cleanup_config: {
        Row: {
          cleanup_enabled: boolean
          id: boolean
        }
        ComputedFields: never
        Insert: {
          cleanup_enabled?: boolean
          id?: boolean
        }
        Update: {
          cleanup_enabled?: boolean
          id?: boolean
        }
        Relationships: []
      }
      catalog_template_retired_files: {
        Row: {
          content_type: string | null
          id: string
          permanently_deleted_at: string | null
          purge_after: string | null
          reason: string
          retired_at: string
          role: string
          storage_path: string
          template_id: string
        }
        ComputedFields: never
        Insert: {
          content_type?: string | null
          id?: string
          permanently_deleted_at?: string | null
          purge_after?: string | null
          reason: string
          retired_at?: string
          role: string
          storage_path: string
          template_id: string
        }
        Update: {
          content_type?: string | null
          id?: string
          permanently_deleted_at?: string | null
          purge_after?: string | null
          reason?: string
          retired_at?: string
          role?: string
          storage_path?: string
          template_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_template_retired_files_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "catalog_editable_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_text_designs: {
        Row: {
          alignment: string
          background_color: string | null
          background_opacity: number
          card_variant_id: string
          created_at: string
          desktop_overrides: NonNullable<Json>
          font_family: string
          font_size: number
          font_weight: number
          id: string
          language_code: string | null
          letter_spacing: number
          line_height: number
          max_lines: number
          mobile_overrides: NonNullable<Json>
          rotation: number
          tablet_overrides: NonNullable<Json>
          text_color: string
          text_height: number | null
          text_outline: boolean
          text_shadow: boolean
          text_width: number
          text_x: number
          text_y: number
          updated_at: string
          vertical_alignment: string
        }
        ComputedFields: never
        Insert: {
          alignment?: string
          background_color?: string | null
          background_opacity?: number
          card_variant_id: string
          created_at?: string
          desktop_overrides?: NonNullable<Json>
          font_family?: string
          font_size?: number
          font_weight?: number
          id?: string
          language_code?: string | null
          letter_spacing?: number
          line_height?: number
          max_lines?: number
          mobile_overrides?: NonNullable<Json>
          rotation?: number
          tablet_overrides?: NonNullable<Json>
          text_color?: string
          text_height?: number | null
          text_outline?: boolean
          text_shadow?: boolean
          text_width?: number
          text_x?: number
          text_y?: number
          updated_at?: string
          vertical_alignment?: string
        }
        Update: {
          alignment?: string
          background_color?: string | null
          background_opacity?: number
          card_variant_id?: string
          created_at?: string
          desktop_overrides?: NonNullable<Json>
          font_family?: string
          font_size?: number
          font_weight?: number
          id?: string
          language_code?: string | null
          letter_spacing?: number
          line_height?: number
          max_lines?: number
          mobile_overrides?: NonNullable<Json>
          rotation?: number
          tablet_overrides?: NonNullable<Json>
          text_color?: string
          text_height?: number | null
          text_outline?: boolean
          text_shadow?: boolean
          text_width?: number
          text_x?: number
          text_y?: number
          updated_at?: string
          vertical_alignment?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_text_designs_card_variant_id_fkey"
            columns: ["card_variant_id"]
            isOneToOne: false
            referencedRelation: "catalog_card_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_text_designs_language_code_fkey"
            columns: ["language_code"]
            isOneToOne: false
            referencedRelation: "languages"
            referencedColumns: ["code"]
          },
        ]
      }
      catalog_theme_translations: {
        Row: {
          created_at: string
          id: string
          language_code: string
          name: string
          theme_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          language_code: string
          name: string
          theme_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          language_code?: string
          name?: string
          theme_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_theme_translations_language_code_fkey"
            columns: ["language_code"]
            isOneToOne: false
            referencedRelation: "languages"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "catalog_theme_translations_theme_id_fkey"
            columns: ["theme_id"]
            isOneToOne: false
            referencedRelation: "catalog_themes"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_themes: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          slug: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      catalog_thumbnail_jobs: {
        Row: {
          completed_at: string | null
          locked_until: string
          object_key: string
          source_asset_id: string
          thumbnail_asset_id: string | null
          token: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          locked_until: string
          object_key: string
          source_asset_id: string
          thumbnail_asset_id?: string | null
          token: string
        }
        Update: {
          completed_at?: string | null
          locked_until?: string
          object_key?: string
          source_asset_id?: string
          thumbnail_asset_id?: string | null
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_thumbnail_jobs_source_asset_id_fkey"
            columns: ["source_asset_id"]
            isOneToOne: true
            referencedRelation: "media_assets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_thumbnail_jobs_thumbnail_asset_id_fkey"
            columns: ["thumbnail_asset_id"]
            isOneToOne: false
            referencedRelation: "media_assets"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_visual_object_translations: {
        Row: {
          created_at: string
          id: string
          language_code: string
          name: string
          updated_at: string
          visual_object_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          language_code: string
          name: string
          updated_at?: string
          visual_object_id: string
        }
        Update: {
          created_at?: string
          id?: string
          language_code?: string
          name?: string
          updated_at?: string
          visual_object_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_visual_object_translations_language_code_fkey"
            columns: ["language_code"]
            isOneToOne: false
            referencedRelation: "languages"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "catalog_visual_object_translations_visual_object_id_fkey"
            columns: ["visual_object_id"]
            isOneToOne: false
            referencedRelation: "catalog_visual_objects"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_visual_objects: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          slug: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      charity_collection_donations: {
        Row: {
          assigned_at: string
          collection_id: string
          donation_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_at?: string
          collection_id: string
          donation_id: string
        }
        Update: {
          assigned_at?: string
          collection_id?: string
          donation_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "charity_collection_donations_collection_id_fkey"
            columns: ["collection_id"]
            isOneToOne: false
            referencedRelation: "charity_collections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "charity_collection_donations_donation_id_fkey"
            columns: ["donation_id"]
            isOneToOne: true
            referencedRelation: "charity_donations"
            referencedColumns: ["id"]
          },
        ]
      }
      charity_collections: {
        Row: {
          amount_eur: number
          close_kind: string | null
          close_reason: string | null
          closed_at: string | null
          closed_by: string | null
          collected_credits: number
          donations_count: number
          id: string
          number: number
          opened_at: string
          status: string
          target_credits: number | null
          transferred_credits: number
        }
        ComputedFields: never
        Insert: {
          amount_eur?: number
          close_kind?: string | null
          close_reason?: string | null
          closed_at?: string | null
          closed_by?: string | null
          collected_credits?: number
          donations_count?: number
          id?: string
          number: number
          opened_at?: string
          status?: string
          target_credits?: number | null
          transferred_credits?: number
        }
        Update: {
          amount_eur?: number
          close_kind?: string | null
          close_reason?: string | null
          closed_at?: string | null
          closed_by?: string | null
          collected_credits?: number
          donations_count?: number
          id?: string
          number?: number
          opened_at?: string
          status?: string
          target_credits?: number | null
          transferred_credits?: number
        }
        Relationships: []
      }
      charity_donations: {
        Row: {
          amount_eur: number
          bonus_txn_id: string | null
          created_at: string
          credits: number
          currency: string
          donation_key: string
          from_bonus: number
          from_purchased: number
          id: string
          is_test: boolean
          origin: NonNullable<Json>
          purchased_txn_id: string | null
          rate_eur: number
          status: string
          status_changed_at: string | null
          status_note: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount_eur: number
          bonus_txn_id?: string | null
          created_at?: string
          credits: number
          currency?: string
          donation_key: string
          from_bonus: number
          from_purchased: number
          id?: string
          is_test?: boolean
          origin?: NonNullable<Json>
          purchased_txn_id?: string | null
          rate_eur: number
          status?: string
          status_changed_at?: string | null
          status_note?: string | null
          user_id: string
        }
        Update: {
          amount_eur?: number
          bonus_txn_id?: string | null
          created_at?: string
          credits?: number
          currency?: string
          donation_key?: string
          from_bonus?: number
          from_purchased?: number
          id?: string
          is_test?: boolean
          origin?: NonNullable<Json>
          purchased_txn_id?: string | null
          rate_eur?: number
          status?: string
          status_changed_at?: string | null
          status_note?: string | null
          user_id?: string
        }
        Relationships: []
      }
      charity_file_removals: {
        Row: {
          attempts: number
          b2_state: string
          completed_at: string | null
          created_at: string
          file_id: string
          id: string
          last_actor: string
          last_error: string | null
          lease_token: string | null
          lease_until: string | null
          object_key: string
          r2_state: string
          requested_by: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          b2_state?: string
          completed_at?: string | null
          created_at?: string
          file_id: string
          id?: string
          last_actor: string
          last_error?: string | null
          lease_token?: string | null
          lease_until?: string | null
          object_key: string
          r2_state?: string
          requested_by: string
          status?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          b2_state?: string
          completed_at?: string | null
          created_at?: string
          file_id?: string
          id?: string
          last_actor?: string
          last_error?: string | null
          lease_token?: string | null
          lease_until?: string | null
          object_key?: string
          r2_state?: string
          requested_by?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "charity_file_removals_file_id_fkey"
            columns: ["file_id"]
            isOneToOne: true
            referencedRelation: "charity_files"
            referencedColumns: ["id"]
          },
        ]
      }
      charity_files: {
        Row: {
          bucket: string
          created_at: string
          created_by: string | null
          id: string
          kind: string
          path: string
          removal_state: string | null
          removed_at: string | null
        }
        ComputedFields: never
        Insert: {
          bucket?: string
          created_at?: string
          created_by?: string | null
          id?: string
          kind: string
          path: string
          removal_state?: string | null
          removed_at?: string | null
        }
        Update: {
          bucket?: string
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: string
          path?: string
          removal_state?: string | null
          removed_at?: string | null
        }
        Relationships: []
      }
      charity_report_collections: {
        Row: {
          added_at: string
          added_by: string | null
          collection_id: string
          report_id: string
        }
        ComputedFields: never
        Insert: {
          added_at?: string
          added_by?: string | null
          collection_id: string
          report_id: string
        }
        Update: {
          added_at?: string
          added_by?: string | null
          collection_id?: string
          report_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "charity_report_collections_collection_id_fkey"
            columns: ["collection_id"]
            isOneToOne: false
            referencedRelation: "charity_collections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "charity_report_collections_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "charity_reports"
            referencedColumns: ["id"]
          },
        ]
      }
      charity_reports: {
        Row: {
          content: NonNullable<Json>
          created_at: string
          created_by: string | null
          first_published_at: string | null
          id: string
          published: Json | null
          published_at: string | null
          status: string
          updated_at: string
          updated_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          content: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          first_published_at?: string | null
          id?: string
          published?: Json | null
          published_at?: string | null
          status?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          content?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          first_published_at?: string | null
          id?: string
          published?: Json | null
          published_at?: string | null
          status?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: []
      }
      charity_settings: {
        Row: {
          collection_target: number | null
          created_at: string
          descriptions: NonNullable<Json>
          enabled: boolean
          id: boolean
          illustration_bucket: string | null
          illustration_path: string | null
          illustration_version: number
          infos: NonNullable<Json>
          owner_authorized: boolean
          rate_eur: number | null
          reports_path: string | null
          titles: NonNullable<Json>
          updated_at: string
          updated_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          collection_target?: number | null
          created_at?: string
          descriptions?: NonNullable<Json>
          enabled?: boolean
          id?: boolean
          illustration_bucket?: string | null
          illustration_path?: string | null
          illustration_version?: number
          infos?: NonNullable<Json>
          owner_authorized?: boolean
          rate_eur?: number | null
          reports_path?: string | null
          titles?: NonNullable<Json>
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          collection_target?: number | null
          created_at?: string
          descriptions?: NonNullable<Json>
          enabled?: boolean
          id?: boolean
          illustration_bucket?: string | null
          illustration_path?: string | null
          illustration_version?: number
          infos?: NonNullable<Json>
          owner_authorized?: boolean
          rate_eur?: number | null
          reports_path?: string | null
          titles?: NonNullable<Json>
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: []
      }
      charity_transfer_confirmations: {
        Row: {
          collection_id: string
          confirmed_at: string
          confirmed_by: string
          credits: number
          id: string
          note: string | null
          report_id: string
          request_key: string
        }
        ComputedFields: never
        Insert: {
          collection_id: string
          confirmed_at?: string
          confirmed_by: string
          credits: number
          id?: string
          note?: string | null
          report_id: string
          request_key: string
        }
        Update: {
          collection_id?: string
          confirmed_at?: string
          confirmed_by?: string
          credits?: number
          id?: string
          note?: string | null
          report_id?: string
          request_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "charity_transfer_confirmations_collection_id_fkey"
            columns: ["collection_id"]
            isOneToOne: false
            referencedRelation: "charity_collections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "charity_transfer_confirmations_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "charity_reports"
            referencedColumns: ["id"]
          },
        ]
      }
      charity_transfer_corrections: {
        Row: {
          collection_id: string
          confirmation_id: string
          corrected_at: string
          corrected_by: string
          credits: number
          id: string
          reason: string
        }
        ComputedFields: never
        Insert: {
          collection_id: string
          confirmation_id: string
          corrected_at?: string
          corrected_by: string
          credits: number
          id?: string
          reason: string
        }
        Update: {
          collection_id?: string
          confirmation_id?: string
          corrected_at?: string
          corrected_by?: string
          credits?: number
          id?: string
          reason?: string
        }
        Relationships: [
          {
            foreignKeyName: "charity_transfer_corrections_collection_id_fkey"
            columns: ["collection_id"]
            isOneToOne: false
            referencedRelation: "charity_collections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "charity_transfer_corrections_confirmation_id_fkey"
            columns: ["confirmation_id"]
            isOneToOne: true
            referencedRelation: "charity_transfer_confirmations"
            referencedColumns: ["id"]
          },
        ]
      }
      cleanup_object_attempts: {
        Row: {
          api_result: string | null
          attempt: number
          error: string | null
          executed_at: string
          id: number
          object_id: string
          operation_id: string
          status: string
          verification: string | null
        }
        ComputedFields: never
        Insert: {
          api_result?: string | null
          attempt: number
          error?: string | null
          executed_at?: string
          id?: number
          object_id: string
          operation_id: string
          status: string
          verification?: string | null
        }
        Update: {
          api_result?: string | null
          attempt?: number
          error?: string | null
          executed_at?: string
          id?: number
          object_id?: string
          operation_id?: string
          status?: string
          verification?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cleanup_object_attempts_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "cleanup_object_audit"
            referencedColumns: ["id"]
          },
        ]
      }
      cleanup_object_audit: {
        Row: {
          api_result: string | null
          attempt: number
          bucket: string
          created_at: string
          deleted_at_snapshot: string | null
          eligibility: NonNullable<Json>
          entity_id: string
          entity_type: string
          error: string | null
          id: string
          key_hash: string
          last_attempt_at: string | null
          next_attempt_at: string | null
          object_key: string
          operation_id: string
          provider: string
          purge_after_snapshot: string | null
          reason: string
          role: string
          status: string
          updated_at: string
          verification: string | null
        }
        ComputedFields: never
        Insert: {
          api_result?: string | null
          attempt?: number
          bucket: string
          created_at?: string
          deleted_at_snapshot?: string | null
          eligibility?: NonNullable<Json>
          entity_id: string
          entity_type: string
          error?: string | null
          id?: string
          key_hash: string
          last_attempt_at?: string | null
          next_attempt_at?: string | null
          object_key: string
          operation_id: string
          provider?: string
          purge_after_snapshot?: string | null
          reason?: string
          role?: string
          status?: string
          updated_at?: string
          verification?: string | null
        }
        Update: {
          api_result?: string | null
          attempt?: number
          bucket?: string
          created_at?: string
          deleted_at_snapshot?: string | null
          eligibility?: NonNullable<Json>
          entity_id?: string
          entity_type?: string
          error?: string | null
          id?: string
          key_hash?: string
          last_attempt_at?: string | null
          next_attempt_at?: string | null
          object_key?: string
          operation_id?: string
          provider?: string
          purge_after_snapshot?: string | null
          reason?: string
          role?: string
          status?: string
          updated_at?: string
          verification?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cleanup_object_audit_operation_id_fkey"
            columns: ["operation_id"]
            isOneToOne: false
            referencedRelation: "cleanup_operations"
            referencedColumns: ["id"]
          },
        ]
      }
      cleanup_operations: {
        Row: {
          attempts: number
          created_at: string
          deleted_at_snapshot: string | null
          entity_id: string
          entity_type: string
          id: string
          initiated_by: string | null
          is_test: boolean
          last_error: string | null
          last_run_at: string | null
          lease_token: string | null
          lease_until: string | null
          manual_early: boolean
          next_attempt_at: string | null
          objects_absent: number
          objects_protected: number
          objects_total: number
          objects_unresolved: number
          objects_verified: number
          owner_user_id: string | null
          purge_after_snapshot: string | null
          reason: string
          record_finalized_at: string | null
          status: string
          trigger_kind: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          deleted_at_snapshot?: string | null
          entity_id: string
          entity_type: string
          id?: string
          initiated_by?: string | null
          is_test?: boolean
          last_error?: string | null
          last_run_at?: string | null
          lease_token?: string | null
          lease_until?: string | null
          manual_early?: boolean
          next_attempt_at?: string | null
          objects_absent?: number
          objects_protected?: number
          objects_total?: number
          objects_unresolved?: number
          objects_verified?: number
          owner_user_id?: string | null
          purge_after_snapshot?: string | null
          reason?: string
          record_finalized_at?: string | null
          status?: string
          trigger_kind?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          created_at?: string
          deleted_at_snapshot?: string | null
          entity_id?: string
          entity_type?: string
          id?: string
          initiated_by?: string | null
          is_test?: boolean
          last_error?: string | null
          last_run_at?: string | null
          lease_token?: string | null
          lease_until?: string | null
          manual_early?: boolean
          next_attempt_at?: string | null
          objects_absent?: number
          objects_protected?: number
          objects_total?: number
          objects_unresolved?: number
          objects_verified?: number
          owner_user_id?: string | null
          purge_after_snapshot?: string | null
          reason?: string
          record_finalized_at?: string | null
          status?: string
          trigger_kind?: string
          updated_at?: string
        }
        Relationships: []
      }
      consent_records: {
        Row: {
          confirmed_at: string
          consent_type: string
          consent_version: string
          created_at: string
          deletion_requested_at: string | null
          id: string
          metadata: NonNullable<Json>
          order_id: string | null
          participant_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          confirmed_at?: string
          consent_type: string
          consent_version: string
          created_at?: string
          deletion_requested_at?: string | null
          id?: string
          metadata?: NonNullable<Json>
          order_id?: string | null
          participant_id?: string | null
          user_id: string
        }
        Update: {
          confirmed_at?: string
          consent_type?: string
          consent_version?: string
          created_at?: string
          deletion_requested_at?: string | null
          id?: string
          metadata?: NonNullable<Json>
          order_id?: string | null
          participant_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "consent_records_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "consent_records_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "order_participants"
            referencedColumns: ["id"]
          },
        ]
      }
      content_marked_copies: {
        Row: {
          activated_at: string | null
          bucket: string
          created_at: string
          id: string
          order_id: string | null
          path: string
          product: string
          project_id: string | null
          provenance_id: string | null
          record_id: string | null
          requirement: string
          results: NonNullable<Json>
          sha256: string | null
          size: number | null
          source_bucket: string
          source_path: string
          source_sha256: string | null
          state: string
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          bucket: string
          created_at?: string
          id?: string
          order_id?: string | null
          path: string
          product: string
          project_id?: string | null
          provenance_id?: string | null
          record_id?: string | null
          requirement: string
          results?: NonNullable<Json>
          sha256?: string | null
          size?: number | null
          source_bucket: string
          source_path: string
          source_sha256?: string | null
          state?: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          activated_at?: string | null
          bucket?: string
          created_at?: string
          id?: string
          order_id?: string | null
          path?: string
          product?: string
          project_id?: string | null
          provenance_id?: string | null
          record_id?: string | null
          requirement?: string
          results?: NonNullable<Json>
          sha256?: string | null
          size?: number | null
          source_bucket?: string
          source_path?: string
          source_sha256?: string | null
          state?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "content_marked_copies_provenance_id_fkey"
            columns: ["provenance_id"]
            isOneToOne: false
            referencedRelation: "content_provenance"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_marked_copies_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: false
            referencedRelation: "content_marking_records"
            referencedColumns: ["id"]
          },
        ]
      }
      content_marking_admin_config: {
        Row: {
          rule_version: string | null
          section: string
          updated_at: string
          updated_by: string | null
          value: NonNullable<Json>
          version: number
        }
        ComputedFields: never
        Insert: {
          rule_version?: string | null
          section: string
          updated_at?: string
          updated_by?: string | null
          value: NonNullable<Json>
          version: number
        }
        Update: {
          rule_version?: string | null
          section?: string
          updated_at?: string
          updated_by?: string | null
          value?: NonNullable<Json>
          version?: number
        }
        Relationships: []
      }
      content_marking_admin_config_history: {
        Row: {
          changed_at: string
          changed_by: string | null
          id: string
          previous: Json | null
          rule_version: string | null
          section: string
          value: NonNullable<Json>
          version: number
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by?: string | null
          id?: string
          previous?: Json | null
          rule_version?: string | null
          section: string
          value: NonNullable<Json>
          version: number
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          id?: string
          previous?: Json | null
          rule_version?: string | null
          section?: string
          value?: NonNullable<Json>
          version?: number
        }
        Relationships: []
      }
      content_marking_backlog_batches: {
        Row: {
          approved_at: string
          approved_by: string
          cost_currency: string
          cost_limit: number
          cost_spent: number
          enqueued_before: string | null
          finished_at: string | null
          id: string
          job_count: number
          max_concurrency: number
          note: string | null
          pause_reason: string | null
          paused_by: string | null
          product: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string
          approved_by: string
          cost_currency: string
          cost_limit: number
          cost_spent?: number
          enqueued_before?: string | null
          finished_at?: string | null
          id?: string
          job_count?: number
          max_concurrency: number
          note?: string | null
          pause_reason?: string | null
          paused_by?: string | null
          product?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          approved_at?: string
          approved_by?: string
          cost_currency?: string
          cost_limit?: number
          cost_spent?: number
          enqueued_before?: string | null
          finished_at?: string | null
          id?: string
          job_count?: number
          max_concurrency?: number
          note?: string | null
          pause_reason?: string | null
          paused_by?: string | null
          product?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      content_marking_expense_warnings: {
        Row: {
          acknowledged_at: string | null
          acknowledged_by: string | null
          currency: string
          estimated: number | null
          first_reached_at: string
          id: string
          last_seen_at: string
          period: string
          reported: number
          scope: string
          threshold: number
          unknown_files: number
        }
        ComputedFields: never
        Insert: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          currency: string
          estimated?: number | null
          first_reached_at?: string
          id?: string
          last_seen_at?: string
          period: string
          reported?: number
          scope: string
          threshold: number
          unknown_files?: number
        }
        Update: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          currency?: string
          estimated?: number | null
          first_reached_at?: string
          id?: string
          last_seen_at?: string
          period?: string
          reported?: number
          scope?: string
          threshold?: number
          unknown_files?: number
        }
        Relationships: []
      }
      content_marking_infrastructure: {
        Row: {
          id: boolean
          worker_checked_at: string | null
          worker_checked_by: string | null
          worker_error: string | null
          worker_report: NonNullable<Json>
          worker_result: string | null
        }
        ComputedFields: never
        Insert: {
          id?: boolean
          worker_checked_at?: string | null
          worker_checked_by?: string | null
          worker_error?: string | null
          worker_report?: NonNullable<Json>
          worker_result?: string | null
        }
        Update: {
          id?: boolean
          worker_checked_at?: string | null
          worker_checked_by?: string | null
          worker_error?: string | null
          worker_report?: NonNullable<Json>
          worker_result?: string | null
        }
        Relationships: []
      }
      content_marking_jobs: {
        Row: {
          attempts: number
          backlog_batch_id: string | null
          bucket: string
          content_created_at: string | null
          content_ref: string
          content_time_source: string | null
          created_at: string
          enqueued_at: string
          finished_at: string | null
          history: NonNullable<Json>
          id: string
          last_error: string | null
          lease_expires_at: string | null
          lease_token: string | null
          max_attempts: number
          next_attempt_at: string
          outcome: string | null
          paid_allowed: boolean
          path: string
          product: string
          project_id: string | null
          requested_at: string | null
          status: string
          updated_at: string
          usage: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          backlog_batch_id?: string | null
          bucket: string
          content_created_at?: string | null
          content_ref: string
          content_time_source?: string | null
          created_at?: string
          enqueued_at?: string
          finished_at?: string | null
          history?: NonNullable<Json>
          id?: string
          last_error?: string | null
          lease_expires_at?: string | null
          lease_token?: string | null
          max_attempts?: number
          next_attempt_at?: string
          outcome?: string | null
          paid_allowed?: boolean
          path: string
          product: string
          project_id?: string | null
          requested_at?: string | null
          status?: string
          updated_at?: string
          usage?: string
          user_id?: string | null
        }
        Update: {
          attempts?: number
          backlog_batch_id?: string | null
          bucket?: string
          content_created_at?: string | null
          content_ref?: string
          content_time_source?: string | null
          created_at?: string
          enqueued_at?: string
          finished_at?: string | null
          history?: NonNullable<Json>
          id?: string
          last_error?: string | null
          lease_expires_at?: string | null
          lease_token?: string | null
          max_attempts?: number
          next_attempt_at?: string
          outcome?: string | null
          paid_allowed?: boolean
          path?: string
          product?: string
          project_id?: string | null
          requested_at?: string | null
          status?: string
          updated_at?: string
          usage?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "content_marking_jobs_backlog_batch_id_fkey"
            columns: ["backlog_batch_id"]
            isOneToOne: false
            referencedRelation: "content_marking_backlog_batches"
            referencedColumns: ["id"]
          },
        ]
      }
      content_marking_records: {
        Row: {
          applied_at: string | null
          attempts: number
          cost: number | null
          cost_currency: string | null
          created_at: string
          credentials: string
          duration_ms: number | null
          failure_reason: string | null
          generator: string | null
          id: string
          lease_expires_at: string | null
          lease_token: string | null
          marked_bucket: string | null
          marked_path: string | null
          marked_sha256: string | null
          marked_size: number | null
          order_id: string | null
          origin: string
          outcome: string
          output_ref: string
          processing: NonNullable<Json>
          product: string
          project_id: string | null
          provenance_id: string
          provenance_version: number
          provider: string | null
          reasons: string[]
          rule_version: string
          status: string
          uncertain: boolean
          updated_at: string
          user_id: string | null
          verification: NonNullable<Json>
          verified_at: string | null
          visible: string
          watermark: string
        }
        ComputedFields: never
        Insert: {
          applied_at?: string | null
          attempts?: number
          cost?: number | null
          cost_currency?: string | null
          created_at?: string
          credentials: string
          duration_ms?: number | null
          failure_reason?: string | null
          generator?: string | null
          id?: string
          lease_expires_at?: string | null
          lease_token?: string | null
          marked_bucket?: string | null
          marked_path?: string | null
          marked_sha256?: string | null
          marked_size?: number | null
          order_id?: string | null
          origin: string
          outcome: string
          output_ref: string
          processing?: NonNullable<Json>
          product: string
          project_id?: string | null
          provenance_id: string
          provenance_version: number
          provider?: string | null
          reasons?: string[]
          rule_version: string
          status: string
          uncertain?: boolean
          updated_at?: string
          user_id?: string | null
          verification?: NonNullable<Json>
          verified_at?: string | null
          visible: string
          watermark: string
        }
        Update: {
          applied_at?: string | null
          attempts?: number
          cost?: number | null
          cost_currency?: string | null
          created_at?: string
          credentials?: string
          duration_ms?: number | null
          failure_reason?: string | null
          generator?: string | null
          id?: string
          lease_expires_at?: string | null
          lease_token?: string | null
          marked_bucket?: string | null
          marked_path?: string | null
          marked_sha256?: string | null
          marked_size?: number | null
          order_id?: string | null
          origin?: string
          outcome?: string
          output_ref?: string
          processing?: NonNullable<Json>
          product?: string
          project_id?: string | null
          provenance_id?: string
          provenance_version?: number
          provider?: string | null
          reasons?: string[]
          rule_version?: string
          status?: string
          uncertain?: boolean
          updated_at?: string
          user_id?: string | null
          verification?: NonNullable<Json>
          verified_at?: string | null
          visible?: string
          watermark?: string
        }
        Relationships: [
          {
            foreignKeyName: "content_marking_records_provenance_id_fkey"
            columns: ["provenance_id"]
            isOneToOne: false
            referencedRelation: "content_provenance"
            referencedColumns: ["id"]
          },
        ]
      }
      content_marking_settings: {
        Row: {
          backlog_batch_max: number
          backlog_concurrency: number
          backlog_cost_currency: string
          backlog_cost_limit: number
          enforced: boolean
          id: boolean
          processing_enabled: boolean
          recording_since: string
          scheduling_enabled: boolean
          scheduling_since: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          backlog_batch_max?: number
          backlog_concurrency?: number
          backlog_cost_currency?: string
          backlog_cost_limit?: number
          enforced?: boolean
          id?: boolean
          processing_enabled?: boolean
          recording_since?: string
          scheduling_enabled?: boolean
          scheduling_since?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          backlog_batch_max?: number
          backlog_concurrency?: number
          backlog_cost_currency?: string
          backlog_cost_limit?: number
          enforced?: boolean
          id?: boolean
          processing_enabled?: boolean
          recording_since?: string
          scheduling_enabled?: boolean
          scheduling_since?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      content_provenance: {
        Row: {
          content_ref: string
          created_at: string
          existing_marks: NonNullable<Json>
          generator: string | null
          id: string
          inspected_at: string | null
          inspection: NonNullable<Json>
          media: string
          order_id: string | null
          origin: string
          product: string
          project_id: string | null
          provider: string | null
          purpose: string | null
          uncertain: boolean
          updated_at: string
          user_id: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          content_ref: string
          created_at?: string
          existing_marks?: NonNullable<Json>
          generator?: string | null
          id?: string
          inspected_at?: string | null
          inspection?: NonNullable<Json>
          media: string
          order_id?: string | null
          origin?: string
          product: string
          project_id?: string | null
          provider?: string | null
          purpose?: string | null
          uncertain?: boolean
          updated_at?: string
          user_id?: string | null
          version?: number
        }
        Update: {
          content_ref?: string
          created_at?: string
          existing_marks?: NonNullable<Json>
          generator?: string | null
          id?: string
          inspected_at?: string | null
          inspection?: NonNullable<Json>
          media?: string
          order_id?: string | null
          origin?: string
          product?: string
          project_id?: string | null
          provider?: string | null
          purpose?: string | null
          uncertain?: boolean
          updated_at?: string
          user_id?: string | null
          version?: number
        }
        Relationships: []
      }
      content_provenance_failures: {
        Row: {
          attempts: number
          content_ref: string
          created_at: string
          error: string | null
          id: string
          input: NonNullable<Json>
          kind: string
          operation_key: string
          product: string
          recovered_at: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          content_ref: string
          created_at?: string
          error?: string | null
          id?: string
          input: NonNullable<Json>
          kind: string
          operation_key: string
          product: string
          recovered_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          content_ref?: string
          created_at?: string
          error?: string | null
          id?: string
          input?: NonNullable<Json>
          kind?: string
          operation_key?: string
          product?: string
          recovered_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      content_provenance_operations: {
        Row: {
          created_at: string
          detail: NonNullable<Json>
          generator: string | null
          id: string
          kind: string
          operation_key: string
          origin_after: string
          provenance_id: string
          provider: string | null
          source_ids: string[]
          uncertain_after: boolean
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          detail?: NonNullable<Json>
          generator?: string | null
          id?: string
          kind: string
          operation_key: string
          origin_after: string
          provenance_id: string
          provider?: string | null
          source_ids?: string[]
          uncertain_after: boolean
        }
        Update: {
          created_at?: string
          detail?: NonNullable<Json>
          generator?: string | null
          id?: string
          kind?: string
          operation_key?: string
          origin_after?: string
          provenance_id?: string
          provider?: string | null
          source_ids?: string[]
          uncertain_after?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "content_provenance_operations_provenance_id_fkey"
            columns: ["provenance_id"]
            isOneToOne: false
            referencedRelation: "content_provenance"
            referencedColumns: ["id"]
          },
        ]
      }
      create_card_generation_log: {
        Row: {
          card_completed_at: string | null
          card_id: string | null
          completed_at: string | null
          error_code: string | null
          error_message: string | null
          generated_at: string | null
          generator_key: string
          id: string
          model: string | null
          outcome: string
          provider: string
          provider_attempt: number
          provider_task_uuid: string | null
          request_id: string
          requested_at: string
          saved_at: string | null
          session_key: string | null
          storage_bucket: string | null
          storage_path: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          card_completed_at?: string | null
          card_id?: string | null
          completed_at?: string | null
          error_code?: string | null
          error_message?: string | null
          generated_at?: string | null
          generator_key: string
          id?: string
          model?: string | null
          outcome?: string
          provider: string
          provider_attempt: number
          provider_task_uuid?: string | null
          request_id: string
          requested_at?: string
          saved_at?: string | null
          session_key?: string | null
          storage_bucket?: string | null
          storage_path?: string | null
          user_id: string
        }
        Update: {
          card_completed_at?: string | null
          card_id?: string | null
          completed_at?: string | null
          error_code?: string | null
          error_message?: string | null
          generated_at?: string | null
          generator_key?: string
          id?: string
          model?: string | null
          outcome?: string
          provider?: string
          provider_attempt?: number
          provider_task_uuid?: string | null
          request_id?: string
          requested_at?: string
          saved_at?: string | null
          session_key?: string | null
          storage_bucket?: string | null
          storage_path?: string | null
          user_id?: string
        }
        Relationships: []
      }
      create_card_mp4_jobs: {
        Row: {
          card_id: string
          completed_at: string | null
          cost_usd: number | null
          created_at: string
          delivered_at: string | null
          duration_seconds: number | null
          error_code: string | null
          extra_retries: number
          failure_history: NonNullable<Json>
          files_deleted_at: string | null
          id: string
          input_snapshot: NonNullable<Json>
          lease_token: string | null
          lease_until: string | null
          next_attempt_at: string
          order_id: string
          output_key: string
          output_receipt: Json | null
          owner_user_id: string
          provider_delay_ms: number | null
          provider_execution_ms: number | null
          provider_job_id: string | null
          recheck_at: string | null
          retry_count: number
          sha256: string | null
          size_bytes: number | null
          status: string
          submitted_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          card_id: string
          completed_at?: string | null
          cost_usd?: number | null
          created_at?: string
          delivered_at?: string | null
          duration_seconds?: number | null
          error_code?: string | null
          extra_retries?: number
          failure_history?: NonNullable<Json>
          files_deleted_at?: string | null
          id?: string
          input_snapshot: NonNullable<Json>
          lease_token?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          order_id: string
          output_key: string
          output_receipt?: Json | null
          owner_user_id: string
          provider_delay_ms?: number | null
          provider_execution_ms?: number | null
          provider_job_id?: string | null
          recheck_at?: string | null
          retry_count?: number
          sha256?: string | null
          size_bytes?: number | null
          status?: string
          submitted_at?: string | null
          updated_at?: string
        }
        Update: {
          card_id?: string
          completed_at?: string | null
          cost_usd?: number | null
          created_at?: string
          delivered_at?: string | null
          duration_seconds?: number | null
          error_code?: string | null
          extra_retries?: number
          failure_history?: NonNullable<Json>
          files_deleted_at?: string | null
          id?: string
          input_snapshot?: NonNullable<Json>
          lease_token?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          order_id?: string
          output_key?: string
          output_receipt?: Json | null
          owner_user_id?: string
          provider_delay_ms?: number | null
          provider_execution_ms?: number | null
          provider_job_id?: string | null
          recheck_at?: string | null
          retry_count?: number
          sha256?: string | null
          size_bytes?: number | null
          status?: string
          submitted_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "create_card_mp4_jobs_card_id_fkey"
            columns: ["card_id"]
            isOneToOne: false
            referencedRelation: "user_greeting_cards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "create_card_mp4_jobs_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "user_card_attempt_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      create_card_music_selections: {
        Row: {
          generation_id: string | null
          library_track_id: string | null
          mode: string
          order_id: string
          owner_user_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          generation_id?: string | null
          library_track_id?: string | null
          mode: string
          order_id: string
          owner_user_id: string
          updated_at?: string
        }
        Update: {
          generation_id?: string | null
          library_track_id?: string | null
          mode?: string
          order_id?: string
          owner_user_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "create_card_music_selections_generation_id_fkey"
            columns: ["generation_id"]
            isOneToOne: false
            referencedRelation: "music_generation_operations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "create_card_music_selections_library_track_id_fkey"
            columns: ["library_track_id"]
            isOneToOne: false
            referencedRelation: "music_tracks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "create_card_music_selections_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "user_card_attempt_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      create_card_package_purchases: {
        Row: {
          created_at: string
          package_id: string
          predecessor_packs: number
          result: NonNullable<Json>
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          package_id: string
          predecessor_packs: number
          result: NonNullable<Json>
          user_id: string
        }
        Update: {
          created_at?: string
          package_id?: string
          predecessor_packs?: number
          result?: NonNullable<Json>
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "create_card_package_purchases_package_id_fkey"
            columns: ["package_id"]
            isOneToOne: false
            referencedRelation: "user_card_attempt_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      create_card_photos: {
        Row: {
          active: boolean
          created_at: string
          detection_method: string
          face_count: number
          files_deleted_at: string | null
          id: string
          order_id: string
          status: string
          storage_bucket: string
          storage_path: string
          user_id: string
          verified_at: string | null
          verified_detector_version: number | null
          verified_face_count: number | null
          verified_sha256: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          detection_method?: string
          face_count: number
          files_deleted_at?: string | null
          id: string
          order_id: string
          status?: string
          storage_bucket?: string
          storage_path: string
          user_id: string
          verified_at?: string | null
          verified_detector_version?: number | null
          verified_face_count?: number | null
          verified_sha256?: string | null
        }
        Update: {
          active?: boolean
          created_at?: string
          detection_method?: string
          face_count?: number
          files_deleted_at?: string | null
          id?: string
          order_id?: string
          status?: string
          storage_bucket?: string
          storage_path?: string
          user_id?: string
          verified_at?: string | null
          verified_detector_version?: number | null
          verified_face_count?: number | null
          verified_sha256?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "create_card_photos_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "user_card_attempt_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_purchase_orders: {
        Row: {
          amount_cents: number
          bonus_credits_granted: number
          confirmed_at: string | null
          created_at: string
          credits: number
          currency: string
          id: string
          provider: string | null
          provider_reference: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          bonus_credits_granted?: number
          confirmed_at?: string | null
          created_at?: string
          credits: number
          currency?: string
          id?: string
          provider?: string | null
          provider_reference?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          amount_cents?: number
          bonus_credits_granted?: number
          confirmed_at?: string | null
          created_at?: string
          credits?: number
          currency?: string
          id?: string
          provider?: string | null
          provider_reference?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      credit_transactions: {
        Row: {
          amount: number
          balance_after: number
          balance_before: number | null
          bucket: string
          created_at: string
          description: string | null
          id: string
          metadata: NonNullable<Json>
          order_id: string | null
          payment_id: string | null
          reference_id: string | null
          source: string | null
          status: string
          txn_type: Database["public"]["Enums"]["credit_txn_type"]
          user_id: string
          wallet_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          balance_after: number
          balance_before?: number | null
          bucket?: string
          created_at?: string
          description?: string | null
          id?: string
          metadata?: NonNullable<Json>
          order_id?: string | null
          payment_id?: string | null
          reference_id?: string | null
          source?: string | null
          status?: string
          txn_type: Database["public"]["Enums"]["credit_txn_type"]
          user_id: string
          wallet_id: string
        }
        Update: {
          amount?: number
          balance_after?: number
          balance_before?: number | null
          bucket?: string
          created_at?: string
          description?: string | null
          id?: string
          metadata?: NonNullable<Json>
          order_id?: string | null
          payment_id?: string | null
          reference_id?: string | null
          source?: string | null
          status?: string
          txn_type?: Database["public"]["Enums"]["credit_txn_type"]
          user_id?: string
          wallet_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "credit_transactions_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_transactions_wallet_id_fkey"
            columns: ["wallet_id"]
            isOneToOne: false
            referencedRelation: "credit_wallets"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_wallets: {
        Row: {
          balance: number
          created_at: string
          id: string
          is_test: boolean
          lifetime_purchased: number
          lifetime_spent: number
          purchased_balance: number
          purchased_lifetime_purchased: number
          purchased_lifetime_spent: number
          reserved: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          balance?: number
          created_at?: string
          id?: string
          is_test?: boolean
          lifetime_purchased?: number
          lifetime_spent?: number
          purchased_balance?: number
          purchased_lifetime_purchased?: number
          purchased_lifetime_spent?: number
          reserved?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          balance?: number
          created_at?: string
          id?: string
          is_test?: boolean
          lifetime_purchased?: number
          lifetime_spent?: number
          purchased_balance?: number
          purchased_lifetime_purchased?: number
          purchased_lifetime_spent?: number
          reserved?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      first_free_captcha_passes: {
        Row: {
          consumed_at: string | null
          expires_at: string
          token_hash: string
          user_id: string
          verified_at: string
        }
        ComputedFields: never
        Insert: {
          consumed_at?: string | null
          expires_at: string
          token_hash: string
          user_id: string
          verified_at?: string
        }
        Update: {
          consumed_at?: string | null
          expires_at?: string
          token_hash?: string
          user_id?: string
          verified_at?: string
        }
        Relationships: []
      }
      first_free_claim_days: {
        Row: {
          accepted: number
          day: string
          rejected: number
        }
        ComputedFields: never
        Insert: {
          accepted?: number
          day: string
          rejected?: number
        }
        Update: {
          accepted?: number
          day?: string
          rejected?: number
        }
        Relationships: []
      }
      first_free_identities: {
        Row: {
          allowed_user: string
          email_hash: string
          order_id: string | null
          updated_at: string
          used: boolean
        }
        ComputedFields: never
        Insert: {
          allowed_user: string
          email_hash: string
          order_id?: string | null
          updated_at?: string
          used: boolean
        }
        Update: {
          allowed_user?: string
          email_hash?: string
          order_id?: string | null
          updated_at?: string
          used?: boolean
        }
        Relationships: []
      }
      first_free_ip_activity: {
        Row: {
          blocked_until: string | null
          ip_hash: string
          requests: number
          updated_at: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          blocked_until?: string | null
          ip_hash: string
          requests?: number
          updated_at?: string
          window_start?: string
        }
        Update: {
          blocked_until?: string | null
          ip_hash?: string
          requests?: number
          updated_at?: string
          window_start?: string
        }
        Relationships: []
      }
      first_free_protection_config: {
        Row: {
          captcha_enabled: boolean
          daily_limit: number | null
          id: boolean
          identity_salt: string
          ip_block_minutes: number
          ip_enabled: boolean
          ip_limit: number
          ip_window_minutes: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          captcha_enabled?: boolean
          daily_limit?: number | null
          id?: boolean
          identity_salt?: string
          ip_block_minutes?: number
          ip_enabled?: boolean
          ip_limit?: number
          ip_window_minutes?: number
          updated_at?: string
        }
        Update: {
          captcha_enabled?: boolean
          daily_limit?: number | null
          id?: boolean
          identity_salt?: string
          ip_block_minutes?: number
          ip_enabled?: boolean
          ip_limit?: number
          ip_window_minutes?: number
          updated_at?: string
        }
        Relationships: []
      }
      generation_attempts: {
        Row: {
          attempt_number: number
          completed_at: string | null
          cost: number | null
          created_at: string
          error_code: string | null
          error_message: string | null
          generation_job_id: string
          id: string
          metadata: NonNullable<Json>
          output_asset_ids: string[]
          provider: string | null
          started_at: string | null
          status: Database["public"]["Enums"]["generation_job_status"]
        }
        ComputedFields: never
        Insert: {
          attempt_number: number
          completed_at?: string | null
          cost?: number | null
          created_at?: string
          error_code?: string | null
          error_message?: string | null
          generation_job_id: string
          id?: string
          metadata?: NonNullable<Json>
          output_asset_ids?: string[]
          provider?: string | null
          started_at?: string | null
          status: Database["public"]["Enums"]["generation_job_status"]
        }
        Update: {
          attempt_number?: number
          completed_at?: string | null
          cost?: number | null
          created_at?: string
          error_code?: string | null
          error_message?: string | null
          generation_job_id?: string
          id?: string
          metadata?: NonNullable<Json>
          output_asset_ids?: string[]
          provider?: string | null
          started_at?: string | null
          status?: Database["public"]["Enums"]["generation_job_status"]
        }
        Relationships: [
          {
            foreignKeyName: "generation_attempts_generation_job_id_fkey"
            columns: ["generation_job_id"]
            isOneToOne: false
            referencedRelation: "generation_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      generation_jobs: {
        Row: {
          actual_provider_cost: number | null
          attempt_number: number
          completed_at: string | null
          created_at: string
          error_code: string | null
          error_message: string | null
          estimated_provider_cost: number | null
          id: string
          input_parameters: NonNullable<Json>
          job_type: string
          order_id: string | null
          priority: number
          provider: string | null
          provider_model: string | null
          provider_request_id: string | null
          started_at: string | null
          status: Database["public"]["Enums"]["generation_job_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          actual_provider_cost?: number | null
          attempt_number?: number
          completed_at?: string | null
          created_at?: string
          error_code?: string | null
          error_message?: string | null
          estimated_provider_cost?: number | null
          id?: string
          input_parameters?: NonNullable<Json>
          job_type: string
          order_id?: string | null
          priority?: number
          provider?: string | null
          provider_model?: string | null
          provider_request_id?: string | null
          started_at?: string | null
          status?: Database["public"]["Enums"]["generation_job_status"]
          updated_at?: string
        }
        Update: {
          actual_provider_cost?: number | null
          attempt_number?: number
          completed_at?: string | null
          created_at?: string
          error_code?: string | null
          error_message?: string | null
          estimated_provider_cost?: number | null
          id?: string
          input_parameters?: NonNullable<Json>
          job_type?: string
          order_id?: string | null
          priority?: number
          provider?: string | null
          provider_model?: string | null
          provider_request_id?: string | null
          started_at?: string | null
          status?: Database["public"]["Enums"]["generation_job_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "generation_jobs_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      generator_capacity_cooldowns: {
        Row: {
          busy_until: string
          generator_key: string
          reason: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          busy_until: string
          generator_key: string
          reason?: string
          updated_at?: string
        }
        Update: {
          busy_until?: string
          generator_key?: string
          reason?: string
          updated_at?: string
        }
        Relationships: []
      }
      generator_capacity_leases: {
        Row: {
          acquired_at: string
          expires_at: string
          function_id: string | null
          generator_key: string
          id: string
          job_key: string | null
          provider: string
          renewed_at: string
        }
        ComputedFields: never
        Insert: {
          acquired_at?: string
          expires_at: string
          function_id?: string | null
          generator_key: string
          id?: string
          job_key?: string | null
          provider: string
          renewed_at?: string
        }
        Update: {
          acquired_at?: string
          expires_at?: string
          function_id?: string | null
          generator_key?: string
          id?: string
          job_key?: string | null
          provider?: string
          renewed_at?: string
        }
        Relationships: []
      }
      generator_catalog_config: {
        Row: {
          enabled: boolean
          id: boolean
          interval_hours: number
          secret: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          id?: boolean
          interval_hours?: number
          secret?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          enabled?: boolean
          id?: boolean
          interval_hours?: number
          secret?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      generator_catalog_models: {
        Row: {
          capabilities: string[]
          capability_source: string | null
          description: string | null
          details_at: string | null
          first_seen_at: string
          id: string
          input_fields: Json | null
          last_seen_at: string
          limits: Json | null
          model_id: string
          name: string
          origin: string
          output_kind: string | null
          pricing: Json | null
          provider: string
          provider_status: string
          provider_status_note: string | null
        }
        ComputedFields: never
        Insert: {
          capabilities?: string[]
          capability_source?: string | null
          description?: string | null
          details_at?: string | null
          first_seen_at?: string
          id?: string
          input_fields?: Json | null
          last_seen_at?: string
          limits?: Json | null
          model_id: string
          name?: string
          origin?: string
          output_kind?: string | null
          pricing?: Json | null
          provider: string
          provider_status?: string
          provider_status_note?: string | null
        }
        Update: {
          capabilities?: string[]
          capability_source?: string | null
          description?: string | null
          details_at?: string | null
          first_seen_at?: string
          id?: string
          input_fields?: Json | null
          last_seen_at?: string
          limits?: Json | null
          model_id?: string
          name?: string
          origin?: string
          output_kind?: string | null
          pricing?: Json | null
          provider?: string
          provider_status?: string
          provider_status_note?: string | null
        }
        Relationships: []
      }
      generator_catalog_sync: {
        Row: {
          baseline_at: string | null
          last_attempt_at: string | null
          last_error: string | null
          last_success_at: string | null
          model_count: number
          provider: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          baseline_at?: string | null
          last_attempt_at?: string | null
          last_error?: string | null
          last_success_at?: string | null
          model_count?: number
          provider: string
          updated_by?: string | null
        }
        Update: {
          baseline_at?: string | null
          last_attempt_at?: string | null
          last_error?: string | null
          last_success_at?: string | null
          model_count?: number
          provider?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      generator_custom_models: {
        Row: {
          active: boolean
          capability: string
          contract: string | null
          created_at: string
          created_by: string | null
          display_name: string
          functions: string[]
          key: string
          model_id: string
          profile: Json | null
          provider: string
          provider_cost_usd: number | null
          removed_at: string | null
          removed_note: string | null
          retired_at: string | null
          source: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          capability: string
          contract?: string | null
          created_at?: string
          created_by?: string | null
          display_name: string
          functions?: string[]
          key: string
          model_id: string
          profile?: Json | null
          provider: string
          provider_cost_usd?: number | null
          removed_at?: string | null
          removed_note?: string | null
          retired_at?: string | null
          source?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          active?: boolean
          capability?: string
          contract?: string | null
          created_at?: string
          created_by?: string | null
          display_name?: string
          functions?: string[]
          key?: string
          model_id?: string
          profile?: Json | null
          provider?: string
          provider_cost_usd?: number | null
          removed_at?: string | null
          removed_note?: string | null
          retired_at?: string | null
          source?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      generator_health_counted: {
        Row: {
          counted_at: string
          job_key: string
          kind: string
          signal_key: string
        }
        ComputedFields: never
        Insert: {
          counted_at?: string
          job_key: string
          kind: string
          signal_key: string
        }
        Update: {
          counted_at?: string
          job_key?: string
          kind?: string
          signal_key?: string
        }
        Relationships: []
      }
      generator_health_signals: {
        Row: {
          failures: number
          first_failure_at: string | null
          generator_key: string | null
          job_keys: NonNullable<Json>
          last_detail: string | null
          last_failure_at: string | null
          last_function: string | null
          last_kind: string | null
          last_success_at: string | null
          provider: string | null
          signal_key: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          failures?: number
          first_failure_at?: string | null
          generator_key?: string | null
          job_keys?: NonNullable<Json>
          last_detail?: string | null
          last_failure_at?: string | null
          last_function?: string | null
          last_kind?: string | null
          last_success_at?: string | null
          provider?: string | null
          signal_key: string
          updated_at?: string
        }
        Update: {
          failures?: number
          first_failure_at?: string | null
          generator_key?: string | null
          job_keys?: NonNullable<Json>
          last_detail?: string | null
          last_failure_at?: string | null
          last_function?: string | null
          last_kind?: string | null
          last_success_at?: string | null
          provider?: string | null
          signal_key?: string
          updated_at?: string
        }
        Relationships: []
      }
      generator_incident_events: {
        Row: {
          action: string
          actor: string | null
          created_at: string
          data: Json | null
          generator_key: string | null
          id: string
          incident_id: string | null
          provider: string | null
          reason: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor?: string | null
          created_at?: string
          data?: Json | null
          generator_key?: string | null
          id?: string
          incident_id?: string | null
          provider?: string | null
          reason?: string | null
        }
        Update: {
          action?: string
          actor?: string | null
          created_at?: string
          data?: Json | null
          generator_key?: string | null
          id?: string
          incident_id?: string | null
          provider?: string | null
          reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "generator_incident_events_incident_id_fkey"
            columns: ["incident_id"]
            isOneToOne: false
            referencedRelation: "generator_incidents"
            referencedColumns: ["id"]
          },
        ]
      }
      generator_incident_jobs: {
        Row: {
          checked_at: string
          detected_at: string
          external_id: string | null
          function_id: string
          generator_key: string | null
          id: string
          incident_id: string
          job_key: string
          nature: string | null
          order_ref: string | null
          output_stored: boolean
          product: string | null
          refunded: boolean | null
          resolved_at: string | null
          review_required: boolean
          source: string
          source_id: string
          source_status: string | null
          state: string
          status_at: string | null
          submitted_at: string
        }
        ComputedFields: never
        Insert: {
          checked_at?: string
          detected_at?: string
          external_id?: string | null
          function_id: string
          generator_key?: string | null
          id?: string
          incident_id: string
          job_key: string
          nature?: string | null
          order_ref?: string | null
          output_stored?: boolean
          product?: string | null
          refunded?: boolean | null
          resolved_at?: string | null
          review_required?: boolean
          source: string
          source_id: string
          source_status?: string | null
          state?: string
          status_at?: string | null
          submitted_at: string
        }
        Update: {
          checked_at?: string
          detected_at?: string
          external_id?: string | null
          function_id?: string
          generator_key?: string | null
          id?: string
          incident_id?: string
          job_key?: string
          nature?: string | null
          order_ref?: string | null
          output_stored?: boolean
          product?: string | null
          refunded?: boolean | null
          resolved_at?: string | null
          review_required?: boolean
          source?: string
          source_id?: string
          source_status?: string | null
          state?: string
          status_at?: string | null
          submitted_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "generator_incident_jobs_incident_id_fkey"
            columns: ["incident_id"]
            isOneToOne: false
            referencedRelation: "generator_incidents"
            referencedColumns: ["id"]
          },
        ]
      }
      generator_incidents: {
        Row: {
          detected_at: string
          function_id: string | null
          generator_key: string | null
          id: string
          kind: string
          last_response: string | null
          last_response_at: string | null
          provider: string | null
          resolved_at: string | null
          resolved_by: string | null
          state: string
          state_changed_at: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          detected_at?: string
          function_id?: string | null
          generator_key?: string | null
          id?: string
          kind: string
          last_response?: string | null
          last_response_at?: string | null
          provider?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          state?: string
          state_changed_at?: string
          updated_at?: string
        }
        Update: {
          detected_at?: string
          function_id?: string | null
          generator_key?: string | null
          id?: string
          kind?: string
          last_response?: string | null
          last_response_at?: string | null
          provider?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          state?: string
          state_changed_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      generator_jobs: {
        Row: {
          attempt_key: string
          attempts: number
          attended_at: string
          claim_token: string | null
          claim_until: string | null
          contacted_at: string | null
          created_at: string
          delivered_at: string | null
          error_code: string | null
          finished_at: string | null
          function_id: string
          generator_key: string | null
          id: string
          input: NonNullable<Json>
          owner_id: string
          product: string
          queued_at: string
          result: Json | null
          resumable: boolean
          state: NonNullable<Json>
          status: string
          subject: string | null
          updated_at: string
          wait_deadline: string
        }
        ComputedFields: never
        Insert: {
          attempt_key: string
          attempts?: number
          attended_at?: string
          claim_token?: string | null
          claim_until?: string | null
          contacted_at?: string | null
          created_at?: string
          delivered_at?: string | null
          error_code?: string | null
          finished_at?: string | null
          function_id: string
          generator_key?: string | null
          id?: string
          input?: NonNullable<Json>
          owner_id: string
          product: string
          queued_at?: string
          result?: Json | null
          resumable?: boolean
          state?: NonNullable<Json>
          status?: string
          subject?: string | null
          updated_at?: string
          wait_deadline: string
        }
        Update: {
          attempt_key?: string
          attempts?: number
          attended_at?: string
          claim_token?: string | null
          claim_until?: string | null
          contacted_at?: string | null
          created_at?: string
          delivered_at?: string | null
          error_code?: string | null
          finished_at?: string | null
          function_id?: string
          generator_key?: string | null
          id?: string
          input?: NonNullable<Json>
          owner_id?: string
          product?: string
          queued_at?: string
          result?: Json | null
          resumable?: boolean
          state?: NonNullable<Json>
          status?: string
          subject?: string | null
          updated_at?: string
          wait_deadline?: string
        }
        Relationships: []
      }
      generator_queue_config: {
        Row: {
          auto_restriction_enabled: boolean
          default_wait_seconds: number
          enabled: boolean
          id: boolean
          incidents_checked_at: string | null
          review_seconds: number
          secret: string | null
          updated_at: string
          wait_seconds: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          auto_restriction_enabled?: boolean
          default_wait_seconds?: number
          enabled?: boolean
          id?: boolean
          incidents_checked_at?: string | null
          review_seconds?: number
          secret?: string | null
          updated_at?: string
          wait_seconds?: NonNullable<Json>
        }
        Update: {
          auto_restriction_enabled?: boolean
          default_wait_seconds?: number
          enabled?: boolean
          id?: boolean
          incidents_checked_at?: string | null
          review_seconds?: number
          secret?: string | null
          updated_at?: string
          wait_seconds?: NonNullable<Json>
        }
        Relationships: []
      }
      generator_queue_tickets: {
        Row: {
          attempts: number
          durable_until: string | null
          enqueued_at: string
          function_id: string | null
          generator_key: string
          id: string
          job_key: string | null
          seen_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          durable_until?: string | null
          enqueued_at?: string
          function_id?: string | null
          generator_key: string
          id?: string
          job_key?: string | null
          seen_at?: string
        }
        Update: {
          attempts?: number
          durable_until?: string | null
          enqueued_at?: string
          function_id?: string | null
          generator_key?: string
          id?: string
          job_key?: string | null
          seen_at?: string
        }
        Relationships: []
      }
      generator_restrictions: {
        Row: {
          created_by: string | null
          expires_at: string | null
          id: string
          incident_id: string | null
          lift_reason: string | null
          lifted_at: string | null
          lifted_by: string | null
          reason: string | null
          restricted_at: string
          scope: string
          source: string
          target: string
        }
        ComputedFields: never
        Insert: {
          created_by?: string | null
          expires_at?: string | null
          id?: string
          incident_id?: string | null
          lift_reason?: string | null
          lifted_at?: string | null
          lifted_by?: string | null
          reason?: string | null
          restricted_at?: string
          scope: string
          source: string
          target: string
        }
        Update: {
          created_by?: string | null
          expires_at?: string | null
          id?: string
          incident_id?: string | null
          lift_reason?: string | null
          lifted_at?: string | null
          lifted_by?: string | null
          reason?: string | null
          restricted_at?: string
          scope?: string
          source?: string
          target?: string
        }
        Relationships: [
          {
            foreignKeyName: "generator_restrictions_incident_id_fkey"
            columns: ["incident_id"]
            isOneToOne: false
            referencedRelation: "generator_incidents"
            referencedColumns: ["id"]
          },
        ]
      }
      gift_card_design_removals: {
        Row: {
          attempts: number
          b2_state: string
          completed_at: string | null
          created_at: string
          design_id: string
          design_snapshot: NonNullable<Json>
          id: string
          last_actor: string
          last_error: string | null
          lease_token: string | null
          lease_until: string | null
          object_key: string
          r2_state: string
          requested_by: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          b2_state?: string
          completed_at?: string | null
          created_at?: string
          design_id: string
          design_snapshot?: NonNullable<Json>
          id?: string
          last_actor: string
          last_error?: string | null
          lease_token?: string | null
          lease_until?: string | null
          object_key: string
          r2_state?: string
          requested_by: string
          status?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          b2_state?: string
          completed_at?: string | null
          created_at?: string
          design_id?: string
          design_snapshot?: NonNullable<Json>
          id?: string
          last_actor?: string
          last_error?: string | null
          lease_token?: string | null
          lease_until?: string | null
          object_key?: string
          r2_state?: string
          requested_by?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "gift_card_design_removals_design_id_fkey"
            columns: ["design_id"]
            isOneToOne: true
            referencedRelation: "gift_card_designs"
            referencedColumns: ["id"]
          },
        ]
      }
      gift_card_design_uses: {
        Row: {
          created_at: string
          design_id: string
          gift_ref: string
          id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          design_id: string
          gift_ref: string
          id?: string
        }
        Update: {
          created_at?: string
          design_id?: string
          gift_ref?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "gift_card_design_uses_design_id_fkey"
            columns: ["design_id"]
            isOneToOne: false
            referencedRelation: "gift_card_designs"
            referencedColumns: ["id"]
          },
        ]
      }
      gift_card_designs: {
        Row: {
          bucket: string
          byte_size: number
          category: string
          created_at: string
          created_by: string
          deleted_at: string | null
          deleted_by: string | null
          height: number
          id: string
          is_default: boolean
          layout: NonNullable<Json>
          mime_type: string
          name: string
          path: string
          published: boolean
          removal_state: string | null
          removed_at: string | null
          role: string
          updated_at: string
          width: number
        }
        ComputedFields: never
        Insert: {
          bucket?: string
          byte_size: number
          category?: string
          created_at?: string
          created_by: string
          deleted_at?: string | null
          deleted_by?: string | null
          height: number
          id?: string
          is_default?: boolean
          layout?: NonNullable<Json>
          mime_type: string
          name: string
          path: string
          published?: boolean
          removal_state?: string | null
          removed_at?: string | null
          role?: string
          updated_at?: string
          width: number
        }
        Update: {
          bucket?: string
          byte_size?: number
          category?: string
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          deleted_by?: string | null
          height?: number
          id?: string
          is_default?: boolean
          layout?: NonNullable<Json>
          mime_type?: string
          name?: string
          path?: string
          published?: boolean
          removal_state?: string | null
          removed_at?: string | null
          role?: string
          updated_at?: string
          width?: number
        }
        Relationships: []
      }
      gift_cards: {
        Row: {
          amount: number
          back_design_id: string | null
          back_layout: Json | null
          customized_at: string | null
          design_id: string | null
          design_layout: Json | null
          editor: NonNullable<Json>
          final_bucket: string | null
          final_path: string | null
          final_sha256: string | null
          final_stored_at: string | null
          greeting_font: string | null
          greeting_text: string
          id: string
          paid_bonus: number
          paid_purchased: number
          prepared_at: string | null
          purchase_key: string
          purchased_at: string
          redeemed_at: string | null
          redeemed_by: string | null
          reserved_credits: number
          revision: number
          share_disabled_at: string | null
          share_language: string | null
          share_nonce: string | null
          share_snapshot: Json | null
          share_token_hash: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          back_design_id?: string | null
          back_layout?: Json | null
          customized_at?: string | null
          design_id?: string | null
          design_layout?: Json | null
          editor?: NonNullable<Json>
          final_bucket?: string | null
          final_path?: string | null
          final_sha256?: string | null
          final_stored_at?: string | null
          greeting_font?: string | null
          greeting_text?: string
          id?: string
          paid_bonus: number
          paid_purchased: number
          prepared_at?: string | null
          purchase_key: string
          purchased_at?: string
          redeemed_at?: string | null
          redeemed_by?: string | null
          reserved_credits: number
          revision?: number
          share_disabled_at?: string | null
          share_language?: string | null
          share_nonce?: string | null
          share_snapshot?: Json | null
          share_token_hash?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          amount?: number
          back_design_id?: string | null
          back_layout?: Json | null
          customized_at?: string | null
          design_id?: string | null
          design_layout?: Json | null
          editor?: NonNullable<Json>
          final_bucket?: string | null
          final_path?: string | null
          final_sha256?: string | null
          final_stored_at?: string | null
          greeting_font?: string | null
          greeting_text?: string
          id?: string
          paid_bonus?: number
          paid_purchased?: number
          prepared_at?: string | null
          purchase_key?: string
          purchased_at?: string
          redeemed_at?: string | null
          redeemed_by?: string | null
          reserved_credits?: number
          revision?: number
          share_disabled_at?: string | null
          share_language?: string | null
          share_nonce?: string | null
          share_snapshot?: Json | null
          share_token_hash?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "gift_cards_back_design_id_fkey"
            columns: ["back_design_id"]
            isOneToOne: false
            referencedRelation: "gift_card_designs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gift_cards_design_id_fkey"
            columns: ["design_id"]
            isOneToOne: false
            referencedRelation: "gift_card_designs"
            referencedColumns: ["id"]
          },
        ]
      }
      greeting_calendar_access: {
        Row: {
          activated_at: string
          auto_renew: boolean
          consent_at: string | null
          consent_months: number | null
          consent_price: number | null
          consent_withdrawn_at: string | null
          created_at: string
          duration_months: number
          expires_at: string
          price_credits: number
          renewal_attempt_at: string | null
          renewal_error: string | null
          renewal_failures: number
          renewed_at: string | null
          terms_version: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          activated_at: string
          auto_renew?: boolean
          consent_at?: string | null
          consent_months?: number | null
          consent_price?: number | null
          consent_withdrawn_at?: string | null
          created_at?: string
          duration_months: number
          expires_at: string
          price_credits: number
          renewal_attempt_at?: string | null
          renewal_error?: string | null
          renewal_failures?: number
          renewed_at?: string | null
          terms_version: number
          updated_at?: string
          user_id: string
        }
        Update: {
          activated_at?: string
          auto_renew?: boolean
          consent_at?: string | null
          consent_months?: number | null
          consent_price?: number | null
          consent_withdrawn_at?: string | null
          created_at?: string
          duration_months?: number
          expires_at?: string
          price_credits?: number
          renewal_attempt_at?: string | null
          renewal_error?: string | null
          renewal_failures?: number
          renewed_at?: string | null
          terms_version?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      greeting_calendar_access_periods: {
        Row: {
          attempts: number
          created_at: string
          duration_months: number
          ends_at: string | null
          failure_reason: string | null
          id: string
          initiated_by: string
          kind: string
          price_credits: number
          request_key: string
          starts_at: string | null
          status: string
          terms_version: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          duration_months: number
          ends_at?: string | null
          failure_reason?: string | null
          id?: string
          initiated_by: string
          kind: string
          price_credits: number
          request_key: string
          starts_at?: string | null
          status: string
          terms_version: number
          updated_at?: string
          user_id: string
        }
        Update: {
          attempts?: number
          created_at?: string
          duration_months?: number
          ends_at?: string | null
          failure_reason?: string | null
          id?: string
          initiated_by?: string
          kind?: string
          price_credits?: number
          request_key?: string
          starts_at?: string | null
          status?: string
          terms_version?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      greeting_calendar_access_terms: {
        Row: {
          duration_months: number
          id: boolean
          price_credits: number
          updated_at: string
          updated_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          duration_months?: number
          id?: boolean
          price_credits?: number
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          duration_months?: number
          id?: boolean
          price_credits?: number
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: []
      }
      greeting_calendar_events: {
        Row: {
          acknowledged_at: string | null
          created_at: string
          current_occurrence_id: string | null
          greeting_id: string | null
          greeting_kind: string | null
          handled_through: string | null
          id: string
          last_reminder_at: string | null
          message: string | null
          next_reminder_at: string | null
          occasion: string
          recipient_name: string
          reminder_count: number
          reminder_date: string
          reminder_time: string
          repeats_annually: boolean
          schedule_set_at: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          acknowledged_at?: string | null
          created_at?: string
          current_occurrence_id?: string | null
          greeting_id?: string | null
          greeting_kind?: string | null
          handled_through?: string | null
          id?: string
          last_reminder_at?: string | null
          message?: string | null
          next_reminder_at?: string | null
          occasion: string
          recipient_name: string
          reminder_count?: number
          reminder_date: string
          reminder_time: string
          repeats_annually?: boolean
          schedule_set_at?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          acknowledged_at?: string | null
          created_at?: string
          current_occurrence_id?: string | null
          greeting_id?: string | null
          greeting_kind?: string | null
          handled_through?: string | null
          id?: string
          last_reminder_at?: string | null
          message?: string | null
          next_reminder_at?: string | null
          occasion?: string
          recipient_name?: string
          reminder_count?: number
          reminder_date?: string
          reminder_time?: string
          repeats_annually?: boolean
          schedule_set_at?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      greeting_calendar_notification_attempts: {
        Row: {
          attempt: number
          error: string | null
          error_kind: string | null
          finished_at: string | null
          id: string
          notification_id: string
          outcome: string | null
          provider: string | null
          provider_message_id: string | null
          started_at: string
        }
        ComputedFields: never
        Insert: {
          attempt: number
          error?: string | null
          error_kind?: string | null
          finished_at?: string | null
          id?: string
          notification_id: string
          outcome?: string | null
          provider?: string | null
          provider_message_id?: string | null
          started_at?: string
        }
        Update: {
          attempt?: number
          error?: string | null
          error_kind?: string | null
          finished_at?: string | null
          id?: string
          notification_id?: string
          outcome?: string | null
          provider?: string | null
          provider_message_id?: string | null
          started_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "greeting_calendar_notification_attempts_notification_id_fkey"
            columns: ["notification_id"]
            isOneToOne: false
            referencedRelation: "greeting_calendar_notifications"
            referencedColumns: ["id"]
          },
        ]
      }
      greeting_calendar_notifications: {
        Row: {
          attempts: number
          created_at: string
          delivery_status: string | null
          delivery_updated_at: string | null
          event_id: string
          expires_at: string
          id: string
          last_error: string | null
          last_error_kind: string | null
          lease_token: string | null
          lease_until: string | null
          next_attempt_at: string
          occurrence_id: string
          processed_at: string | null
          provider: string | null
          provider_message_id: string | null
          scheduled_for: string
          slot: number
          status: string
          stop_reason: string | null
          submit_started_at: string | null
          submitted_at: string | null
          updated_at: string
          user_id: string
          worker: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          delivery_status?: string | null
          delivery_updated_at?: string | null
          event_id: string
          expires_at: string
          id?: string
          last_error?: string | null
          last_error_kind?: string | null
          lease_token?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          occurrence_id: string
          processed_at?: string | null
          provider?: string | null
          provider_message_id?: string | null
          scheduled_for: string
          slot: number
          status?: string
          stop_reason?: string | null
          submit_started_at?: string | null
          submitted_at?: string | null
          updated_at?: string
          user_id: string
          worker?: string | null
        }
        Update: {
          attempts?: number
          created_at?: string
          delivery_status?: string | null
          delivery_updated_at?: string | null
          event_id?: string
          expires_at?: string
          id?: string
          last_error?: string | null
          last_error_kind?: string | null
          lease_token?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          occurrence_id?: string
          processed_at?: string | null
          provider?: string | null
          provider_message_id?: string | null
          scheduled_for?: string
          slot?: number
          status?: string
          stop_reason?: string | null
          submit_started_at?: string | null
          submitted_at?: string | null
          updated_at?: string
          user_id?: string
          worker?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "greeting_calendar_notifications_occurrence_id_fkey"
            columns: ["occurrence_id"]
            isOneToOne: false
            referencedRelation: "greeting_calendar_occurrences"
            referencedColumns: ["id"]
          },
        ]
      }
      greeting_calendar_occurrences: {
        Row: {
          acknowledged_at: string | null
          acknowledged_via: string | null
          closed_at: string | null
          created_at: string
          ends_at: string
          event_id: string
          failed_count: number
          first_reminder_at: string
          id: string
          last_slot: number
          last_submitted_at: string | null
          message: string | null
          missed_count: number
          occasion: string
          occurrence_date: string
          recipient_name: string
          status: string
          stop_reason: string | null
          submitted_count: number
          timezone: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          acknowledged_at?: string | null
          acknowledged_via?: string | null
          closed_at?: string | null
          created_at?: string
          ends_at: string
          event_id: string
          failed_count?: number
          first_reminder_at: string
          id?: string
          last_slot?: number
          last_submitted_at?: string | null
          message?: string | null
          missed_count?: number
          occasion: string
          occurrence_date: string
          recipient_name: string
          status?: string
          stop_reason?: string | null
          submitted_count?: number
          timezone: string
          updated_at?: string
          user_id: string
        }
        Update: {
          acknowledged_at?: string | null
          acknowledged_via?: string | null
          closed_at?: string | null
          created_at?: string
          ends_at?: string
          event_id?: string
          failed_count?: number
          first_reminder_at?: string
          id?: string
          last_slot?: number
          last_submitted_at?: string | null
          message?: string | null
          missed_count?: number
          occasion?: string
          occurrence_date?: string
          recipient_name?: string
          status?: string
          stop_reason?: string | null
          submitted_count?: number
          timezone?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      greeting_calendar_preferences: {
        Row: {
          created_at: string
          language: string
          timezone: string
          timezone_source: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          language?: string
          timezone: string
          timezone_source?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          language?: string
          timezone?: string
          timezone_source?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      greeting_calendar_reminder_config: {
        Row: {
          activations_enabled: boolean
          alert_delay_minutes: number
          alert_failures: number
          alert_idle_minutes: number
          alert_queue_size: number
          claim_batch: number
          critical_delay_minutes: number
          delivery_enabled: boolean
          email_provider: string
          history_retention_months: number | null
          id: boolean
          lease_seconds: number
          max_attempts: number
          max_events: number
          message_max: number
          paid_access_required: boolean
          rate_per_minute: number
          retry_base_seconds: number
          run_budget_ms: number
          schedule_batch: number
          scheduler_enabled: boolean
          scheduler_enabled_at: string | null
          send_concurrency: number
          site_url: string
          updated_at: string
          updated_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          activations_enabled?: boolean
          alert_delay_minutes?: number
          alert_failures?: number
          alert_idle_minutes?: number
          alert_queue_size?: number
          claim_batch?: number
          critical_delay_minutes?: number
          delivery_enabled?: boolean
          email_provider?: string
          history_retention_months?: number | null
          id?: boolean
          lease_seconds?: number
          max_attempts?: number
          max_events?: number
          message_max?: number
          paid_access_required?: boolean
          rate_per_minute?: number
          retry_base_seconds?: number
          run_budget_ms?: number
          schedule_batch?: number
          scheduler_enabled?: boolean
          scheduler_enabled_at?: string | null
          send_concurrency?: number
          site_url?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          activations_enabled?: boolean
          alert_delay_minutes?: number
          alert_failures?: number
          alert_idle_minutes?: number
          alert_queue_size?: number
          claim_batch?: number
          critical_delay_minutes?: number
          delivery_enabled?: boolean
          email_provider?: string
          history_retention_months?: number | null
          id?: boolean
          lease_seconds?: number
          max_attempts?: number
          max_events?: number
          message_max?: number
          paid_access_required?: boolean
          rate_per_minute?: number
          retry_base_seconds?: number
          run_budget_ms?: number
          schedule_batch?: number
          scheduler_enabled?: boolean
          scheduler_enabled_at?: string | null
          send_concurrency?: number
          site_url?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: []
      }
      greeting_calendar_reminder_incidents: {
        Row: {
          alert_sent_at: string | null
          detail: NonNullable<Json>
          first_seen_at: string
          hits: number
          id: string
          kind: string
          last_seen_at: string
          resolved_at: string | null
          resolved_by: string | null
          severity: string
          status: string
        }
        ComputedFields: never
        Insert: {
          alert_sent_at?: string | null
          detail?: NonNullable<Json>
          first_seen_at?: string
          hits?: number
          id?: string
          kind: string
          last_seen_at?: string
          resolved_at?: string | null
          resolved_by?: string | null
          severity?: string
          status?: string
        }
        Update: {
          alert_sent_at?: string | null
          detail?: NonNullable<Json>
          first_seen_at?: string
          hits?: number
          id?: string
          kind?: string
          last_seen_at?: string
          resolved_at?: string | null
          resolved_by?: string | null
          severity?: string
          status?: string
        }
        Relationships: []
      }
      greeting_calendar_reminder_state: {
        Row: {
          consecutive_failures: number
          id: boolean
          last_cleanup_at: string | null
          last_cleanup_removed: number
          last_delivery_at: string | null
          last_delivery_stats: NonNullable<Json>
          last_error: string | null
          last_error_at: string | null
          last_recovered: number
          last_run_at: string | null
          last_scheduled: number
          last_success_at: string | null
          rate_blocked_until: string | null
          rate_window_start: string | null
          rate_window_used: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          consecutive_failures?: number
          id?: boolean
          last_cleanup_at?: string | null
          last_cleanup_removed?: number
          last_delivery_at?: string | null
          last_delivery_stats?: NonNullable<Json>
          last_error?: string | null
          last_error_at?: string | null
          last_recovered?: number
          last_run_at?: string | null
          last_scheduled?: number
          last_success_at?: string | null
          rate_blocked_until?: string | null
          rate_window_start?: string | null
          rate_window_used?: number
          updated_at?: string
        }
        Update: {
          consecutive_failures?: number
          id?: boolean
          last_cleanup_at?: string | null
          last_cleanup_removed?: number
          last_delivery_at?: string | null
          last_delivery_stats?: NonNullable<Json>
          last_error?: string | null
          last_error_at?: string | null
          last_recovered?: number
          last_run_at?: string | null
          last_scheduled?: number
          last_success_at?: string | null
          rate_blocked_until?: string | null
          rate_window_start?: string | null
          rate_window_used?: number
          updated_at?: string
        }
        Relationships: []
      }
      greeting_calendar_schedule_changes: {
        Row: {
          change: string
          changed_at: string
          event_id: string
          id: string
          new_annual: boolean | null
          new_date: string | null
          new_time: string | null
          new_timezone: string | null
          old_annual: boolean | null
          old_date: string | null
          old_time: string | null
          old_timezone: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          change: string
          changed_at?: string
          event_id: string
          id?: string
          new_annual?: boolean | null
          new_date?: string | null
          new_time?: string | null
          new_timezone?: string | null
          old_annual?: boolean | null
          old_date?: string | null
          old_time?: string | null
          old_timezone?: string | null
          user_id: string
        }
        Update: {
          change?: string
          changed_at?: string
          event_id?: string
          id?: string
          new_annual?: boolean | null
          new_date?: string | null
          new_time?: string | null
          new_timezone?: string | null
          old_annual?: boolean | null
          old_date?: string | null
          old_time?: string | null
          old_timezone?: string | null
          user_id?: string
        }
        Relationships: []
      }
      hero_showcase_cards: {
        Row: {
          alt_text: string | null
          created_at: string
          created_by: string | null
          gradient: string | null
          id: string
          image_url: string | null
          is_enabled: boolean
          link_to: string
          sort_order: number
          storage_bucket: string | null
          storage_path: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          alt_text?: string | null
          created_at?: string
          created_by?: string | null
          gradient?: string | null
          id?: string
          image_url?: string | null
          is_enabled?: boolean
          link_to?: string
          sort_order?: number
          storage_bucket?: string | null
          storage_path?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          alt_text?: string | null
          created_at?: string
          created_by?: string | null
          gradient?: string | null
          id?: string
          image_url?: string | null
          is_enabled?: boolean
          link_to?: string
          sort_order?: number
          storage_bucket?: string | null
          storage_path?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      image_attempt_reservations: {
        Row: {
          claim_token: string
          created_at: string
          diagnostics: NonNullable<Json>
          duplicate_of: string | null
          error_code: string | null
          id: string
          input_hash: string
          prepared_prompt: string | null
          product: string
          provider_key: string | null
          provider_outcome: string | null
          provider_task_id: string | null
          request_id: string
          reserved_until: string
          session_key: string
          state: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          claim_token?: string
          created_at?: string
          diagnostics?: NonNullable<Json>
          duplicate_of?: string | null
          error_code?: string | null
          id?: string
          input_hash: string
          prepared_prompt?: string | null
          product: string
          provider_key?: string | null
          provider_outcome?: string | null
          provider_task_id?: string | null
          request_id: string
          reserved_until?: string
          session_key: string
          state?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          claim_token?: string
          created_at?: string
          diagnostics?: NonNullable<Json>
          duplicate_of?: string | null
          error_code?: string | null
          id?: string
          input_hash?: string
          prepared_prompt?: string | null
          product?: string
          provider_key?: string | null
          provider_outcome?: string | null
          provider_task_id?: string | null
          request_id?: string
          reserved_until?: string
          session_key?: string
          state?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      languages: {
        Row: {
          code: string
          created_at: string
          id: string
          is_active: boolean
          name: string
          native_name: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          native_name: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          native_name?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      live_card_animations: {
        Row: {
          admin_resolution: Json | null
          aspect_ratio: string | null
          capacity_queued_at: string | null
          capacity_wait_deadline: string | null
          charge_txn_id: string | null
          completed_at: string | null
          created_at: string
          credits_charged: number
          deleted_at: string | null
          deleted_by: string | null
          delivered_at: string | null
          delivery_status: string | null
          duration_seconds: number
          error_code: string | null
          error_message: string | null
          final_bucket: string | null
          final_has_text: boolean
          final_mime: string | null
          final_path: string | null
          finalized_at: string | null
          generator_key: string | null
          generator_model: string | null
          greeting_keywords: string[]
          greeting_mode: string
          greeting_text: string
          id: string
          is_shared: boolean
          last_provider_response: string | null
          last_reconcile_at: string | null
          metadata: NonNullable<Json>
          music_settings: NonNullable<Json>
          music_storage_bucket: string | null
          music_storage_path: string | null
          permanently_deleted_at: string | null
          prediction_id: string | null
          price_credits: number | null
          prompt: string
          prompt_en: string | null
          prompt_lang: string | null
          purge_after: string | null
          reconcile_until: string | null
          recovery_checks: number
          resolution: string | null
          review_reason: string | null
          review_required: boolean
          scheduled_send_at: string | null
          session_id: string | null
          share_slug: string | null
          sound_enabled: boolean
          source_bucket: string | null
          source_card_id: string | null
          source_path: string | null
          status: string
          storage_bucket: string | null
          storage_path: string | null
          submission_attempts: NonNullable<Json>
          submission_claimed_at: string | null
          submission_key: string | null
          submission_state: string | null
          submission_token: string | null
          text_design: NonNullable<Json>
          text_saved_at: string | null
          title: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          admin_resolution?: Json | null
          aspect_ratio?: string | null
          capacity_queued_at?: string | null
          capacity_wait_deadline?: string | null
          charge_txn_id?: string | null
          completed_at?: string | null
          created_at?: string
          credits_charged?: number
          deleted_at?: string | null
          deleted_by?: string | null
          delivered_at?: string | null
          delivery_status?: string | null
          duration_seconds?: number
          error_code?: string | null
          error_message?: string | null
          final_bucket?: string | null
          final_has_text?: boolean
          final_mime?: string | null
          final_path?: string | null
          finalized_at?: string | null
          generator_key?: string | null
          generator_model?: string | null
          greeting_keywords?: string[]
          greeting_mode?: string
          greeting_text?: string
          id?: string
          is_shared?: boolean
          last_provider_response?: string | null
          last_reconcile_at?: string | null
          metadata?: NonNullable<Json>
          music_settings?: NonNullable<Json>
          music_storage_bucket?: string | null
          music_storage_path?: string | null
          permanently_deleted_at?: string | null
          prediction_id?: string | null
          price_credits?: number | null
          prompt?: string
          prompt_en?: string | null
          prompt_lang?: string | null
          purge_after?: string | null
          reconcile_until?: string | null
          recovery_checks?: number
          resolution?: string | null
          review_reason?: string | null
          review_required?: boolean
          scheduled_send_at?: string | null
          session_id?: string | null
          share_slug?: string | null
          sound_enabled?: boolean
          source_bucket?: string | null
          source_card_id?: string | null
          source_path?: string | null
          status?: string
          storage_bucket?: string | null
          storage_path?: string | null
          submission_attempts?: NonNullable<Json>
          submission_claimed_at?: string | null
          submission_key?: string | null
          submission_state?: string | null
          submission_token?: string | null
          text_design?: NonNullable<Json>
          text_saved_at?: string | null
          title?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          admin_resolution?: Json | null
          aspect_ratio?: string | null
          capacity_queued_at?: string | null
          capacity_wait_deadline?: string | null
          charge_txn_id?: string | null
          completed_at?: string | null
          created_at?: string
          credits_charged?: number
          deleted_at?: string | null
          deleted_by?: string | null
          delivered_at?: string | null
          delivery_status?: string | null
          duration_seconds?: number
          error_code?: string | null
          error_message?: string | null
          final_bucket?: string | null
          final_has_text?: boolean
          final_mime?: string | null
          final_path?: string | null
          finalized_at?: string | null
          generator_key?: string | null
          generator_model?: string | null
          greeting_keywords?: string[]
          greeting_mode?: string
          greeting_text?: string
          id?: string
          is_shared?: boolean
          last_provider_response?: string | null
          last_reconcile_at?: string | null
          metadata?: NonNullable<Json>
          music_settings?: NonNullable<Json>
          music_storage_bucket?: string | null
          music_storage_path?: string | null
          permanently_deleted_at?: string | null
          prediction_id?: string | null
          price_credits?: number | null
          prompt?: string
          prompt_en?: string | null
          prompt_lang?: string | null
          purge_after?: string | null
          reconcile_until?: string | null
          recovery_checks?: number
          resolution?: string | null
          review_reason?: string | null
          review_required?: boolean
          scheduled_send_at?: string | null
          session_id?: string | null
          share_slug?: string | null
          sound_enabled?: boolean
          source_bucket?: string | null
          source_card_id?: string | null
          source_path?: string | null
          status?: string
          storage_bucket?: string | null
          storage_path?: string | null
          submission_attempts?: NonNullable<Json>
          submission_claimed_at?: string | null
          submission_key?: string | null
          submission_state?: string | null
          submission_token?: string | null
          text_design?: NonNullable<Json>
          text_saved_at?: string | null
          title?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "live_card_animations_source_card_id_fkey"
            columns: ["source_card_id"]
            isOneToOne: false
            referencedRelation: "live_greeting_cards"
            referencedColumns: ["id"]
          },
        ]
      }
      live_card_attempt_sessions: {
        Row: {
          attempts_used: number
          created_at: string
          deleted_at: string | null
          delivered_animation_id: string | null
          delivery_channel: string | null
          first_delivered_at: string | null
          id: string
          lifecycle_version: number
          media_write_until: string | null
          music_files_deleted_at: string | null
          packs_purchased: number
          paid_attempts: number
          paid_credits: number
          permanently_deleted_at: string | null
          purge_started_at: string | null
          recovery_deadline: string | null
          recovery_hold_until: string | null
          recovery_started_at: string | null
          retention_deadline: string | null
          session_key: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempts_used?: number
          created_at?: string
          deleted_at?: string | null
          delivered_animation_id?: string | null
          delivery_channel?: string | null
          first_delivered_at?: string | null
          id?: string
          lifecycle_version?: number
          media_write_until?: string | null
          music_files_deleted_at?: string | null
          packs_purchased?: number
          paid_attempts?: number
          paid_credits?: number
          permanently_deleted_at?: string | null
          purge_started_at?: string | null
          recovery_deadline?: string | null
          recovery_hold_until?: string | null
          recovery_started_at?: string | null
          retention_deadline?: string | null
          session_key: string
          updated_at?: string
          user_id: string
        }
        Update: {
          attempts_used?: number
          created_at?: string
          deleted_at?: string | null
          delivered_animation_id?: string | null
          delivery_channel?: string | null
          first_delivered_at?: string | null
          id?: string
          lifecycle_version?: number
          media_write_until?: string | null
          music_files_deleted_at?: string | null
          packs_purchased?: number
          paid_attempts?: number
          paid_credits?: number
          permanently_deleted_at?: string | null
          purge_started_at?: string | null
          recovery_deadline?: string | null
          recovery_hold_until?: string | null
          recovery_started_at?: string | null
          retention_deadline?: string | null
          session_key?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      live_card_photos: {
        Row: {
          active: boolean
          created_at: string
          detection_method: string
          face_count: number
          files_deleted_at: string | null
          id: string
          order_id: string
          status: string
          storage_bucket: string
          storage_path: string
          user_id: string
          verified_at: string | null
          verified_face_count: number | null
          verified_sha256: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          detection_method?: string
          face_count: number
          files_deleted_at?: string | null
          id: string
          order_id: string
          status?: string
          storage_bucket?: string
          storage_path: string
          user_id: string
          verified_at?: string | null
          verified_face_count?: number | null
          verified_sha256?: string | null
        }
        Update: {
          active?: boolean
          created_at?: string
          detection_method?: string
          face_count?: number
          files_deleted_at?: string | null
          id?: string
          order_id?: string
          status?: string
          storage_bucket?: string
          storage_path?: string
          user_id?: string
          verified_at?: string | null
          verified_face_count?: number | null
          verified_sha256?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "live_card_photos_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "live_card_attempt_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      live_cards_dispatch_config: {
        Row: {
          enabled: boolean
          id: boolean
          secret: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          id?: boolean
          secret?: string
          updated_at?: string
        }
        Update: {
          enabled?: boolean
          id?: boolean
          secret?: string
          updated_at?: string
        }
        Relationships: []
      }
      live_greeting_cards: {
        Row: {
          animation_prompt: string | null
          animation_prompt_en: string | null
          aspect_ratio: string | null
          created_at: string
          deleted_at: string | null
          duration_seconds: number | null
          generator_key: string | null
          generator_model: string | null
          height: number | null
          id: string
          metadata: NonNullable<Json>
          permanently_deleted_at: string | null
          price_credits: number | null
          prompt: string
          prompt_en: string | null
          prompt_lang: string | null
          purge_after: string | null
          session_id: string | null
          source: string
          status: string
          storage_bucket: string
          storage_path: string
          storage_routing: string | null
          updated_at: string
          user_id: string
          video_generator_key: string | null
          video_status: string | null
          video_storage_bucket: string | null
          video_storage_path: string | null
          width: number | null
        }
        ComputedFields: never
        Insert: {
          animation_prompt?: string | null
          animation_prompt_en?: string | null
          aspect_ratio?: string | null
          created_at?: string
          deleted_at?: string | null
          duration_seconds?: number | null
          generator_key?: string | null
          generator_model?: string | null
          height?: number | null
          id?: string
          metadata?: NonNullable<Json>
          permanently_deleted_at?: string | null
          price_credits?: number | null
          prompt?: string
          prompt_en?: string | null
          prompt_lang?: string | null
          purge_after?: string | null
          session_id?: string | null
          source?: string
          status?: string
          storage_bucket: string
          storage_path: string
          storage_routing?: string | null
          updated_at?: string
          user_id: string
          video_generator_key?: string | null
          video_status?: string | null
          video_storage_bucket?: string | null
          video_storage_path?: string | null
          width?: number | null
        }
        Update: {
          animation_prompt?: string | null
          animation_prompt_en?: string | null
          aspect_ratio?: string | null
          created_at?: string
          deleted_at?: string | null
          duration_seconds?: number | null
          generator_key?: string | null
          generator_model?: string | null
          height?: number | null
          id?: string
          metadata?: NonNullable<Json>
          permanently_deleted_at?: string | null
          price_credits?: number | null
          prompt?: string
          prompt_en?: string | null
          prompt_lang?: string | null
          purge_after?: string | null
          session_id?: string | null
          source?: string
          status?: string
          storage_bucket?: string
          storage_path?: string
          storage_routing?: string | null
          updated_at?: string
          user_id?: string
          video_generator_key?: string | null
          video_status?: string | null
          video_storage_bucket?: string | null
          video_storage_path?: string | null
          width?: number | null
        }
        Relationships: []
      }
      media_assets: {
        Row: {
          asset_type: Database["public"]["Enums"]["asset_type"]
          checksum: string | null
          created_at: string
          deleted_at: string | null
          duration_seconds: number | null
          file_size: number | null
          height: number | null
          id: string
          metadata: NonNullable<Json>
          mime_type: string | null
          moderation_status: Database["public"]["Enums"]["moderation_status"]
          order_id: string | null
          original_filename: string | null
          owner_user_id: string | null
          processing_status: Database["public"]["Enums"]["asset_processing_status"]
          purpose: string | null
          storage_bucket: string
          storage_path: string
          updated_at: string
          visibility: Database["public"]["Enums"]["asset_visibility"]
          width: number | null
        }
        ComputedFields: never
        Insert: {
          asset_type: Database["public"]["Enums"]["asset_type"]
          checksum?: string | null
          created_at?: string
          deleted_at?: string | null
          duration_seconds?: number | null
          file_size?: number | null
          height?: number | null
          id?: string
          metadata?: NonNullable<Json>
          mime_type?: string | null
          moderation_status?: Database["public"]["Enums"]["moderation_status"]
          order_id?: string | null
          original_filename?: string | null
          owner_user_id?: string | null
          processing_status?: Database["public"]["Enums"]["asset_processing_status"]
          purpose?: string | null
          storage_bucket: string
          storage_path: string
          updated_at?: string
          visibility?: Database["public"]["Enums"]["asset_visibility"]
          width?: number | null
        }
        Update: {
          asset_type?: Database["public"]["Enums"]["asset_type"]
          checksum?: string | null
          created_at?: string
          deleted_at?: string | null
          duration_seconds?: number | null
          file_size?: number | null
          height?: number | null
          id?: string
          metadata?: NonNullable<Json>
          mime_type?: string | null
          moderation_status?: Database["public"]["Enums"]["moderation_status"]
          order_id?: string | null
          original_filename?: string | null
          owner_user_id?: string | null
          processing_status?: Database["public"]["Enums"]["asset_processing_status"]
          purpose?: string | null
          storage_bucket?: string
          storage_path?: string
          updated_at?: string
          visibility?: Database["public"]["Enums"]["asset_visibility"]
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "media_assets_order_fk"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_admin_extensions: {
        Row: {
          actor_user_id: string
          book_id: string
          created_at: string
          duration_days: number
          duration_months: number
          id: string
          kind: string
          new_expires_at: string
          previous_expires_at: string
          reason: string
          request_key: string
          service: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          actor_user_id: string
          book_id: string
          created_at?: string
          duration_days: number
          duration_months: number
          id?: string
          kind?: string
          new_expires_at: string
          previous_expires_at: string
          reason: string
          request_key: string
          service: string
          user_id: string
        }
        Update: {
          actor_user_id?: string
          book_id?: string
          created_at?: string
          duration_days?: number
          duration_months?: number
          id?: string
          kind?: string
          new_expires_at?: string
          previous_expires_at?: string
          reason?: string
          request_key?: string
          service?: string
          user_id?: string
        }
        Relationships: []
      }
      memory_book_auto_renewals: {
        Row: {
          attempts: number
          book_id: string
          consent_at: string | null
          consent_version: string | null
          cycle_end: string | null
          enabled: boolean
          last_attempt_at: string | null
          last_charged: number | null
          last_error: string | null
          last_success_at: string | null
          max_price: number | null
          next_attempt_at: string | null
          offer_code: string | null
          quoted_price: number | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          book_id: string
          consent_at?: string | null
          consent_version?: string | null
          cycle_end?: string | null
          enabled?: boolean
          last_attempt_at?: string | null
          last_charged?: number | null
          last_error?: string | null
          last_success_at?: string | null
          max_price?: number | null
          next_attempt_at?: string | null
          offer_code?: string | null
          quoted_price?: number | null
          updated_at?: string
          user_id: string
        }
        Update: {
          attempts?: number
          book_id?: string
          consent_at?: string | null
          consent_version?: string | null
          cycle_end?: string | null
          enabled?: boolean
          last_attempt_at?: string | null
          last_charged?: number | null
          last_error?: string | null
          last_success_at?: string | null
          max_price?: number | null
          next_attempt_at?: string | null
          offer_code?: string | null
          quoted_price?: number | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_auto_renewals_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: true
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_book_auto_renewals_offer_code_fkey"
            columns: ["offer_code"]
            isOneToOne: false
            referencedRelation: "memory_book_storage_offers"
            referencedColumns: ["code"]
          },
        ]
      }
      memory_book_backup_dispatch_config: {
        Row: {
          enabled: boolean
          endpoint: string | null
          id: boolean
          secret: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          endpoint?: string | null
          id?: boolean
          secret?: string
        }
        Update: {
          enabled?: boolean
          endpoint?: string | null
          id?: boolean
          secret?: string
        }
        Relationships: []
      }
      memory_book_decorations: {
        Row: {
          bucket: string
          byte_size: number | null
          category: string
          created_at: string
          created_by: string | null
          deleted_at: string | null
          deleted_by: string | null
          enabled: boolean
          file_type: string
          has_alpha: boolean | null
          height: number | null
          id: string
          lineage_id: string | null
          name: string
          origin: string
          path: string
          recolorable: boolean
          sort_order: number
          superseded_at: string | null
          tags: string[]
          updated_at: string
          updated_by: string | null
          version: number
          width: number | null
        }
        ComputedFields: never
        Insert: {
          bucket?: string
          byte_size?: number | null
          category: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          enabled?: boolean
          file_type: string
          has_alpha?: boolean | null
          height?: number | null
          id?: string
          lineage_id?: string | null
          name?: string
          origin?: string
          path: string
          recolorable?: boolean
          sort_order?: number
          superseded_at?: string | null
          tags?: string[]
          updated_at?: string
          updated_by?: string | null
          version?: number
          width?: number | null
        }
        Update: {
          bucket?: string
          byte_size?: number | null
          category?: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          enabled?: boolean
          file_type?: string
          has_alpha?: boolean | null
          height?: number | null
          id?: string
          lineage_id?: string | null
          name?: string
          origin?: string
          path?: string
          recolorable?: boolean
          sort_order?: number
          superseded_at?: string | null
          tags?: string[]
          updated_at?: string
          updated_by?: string | null
          version?: number
          width?: number | null
        }
        Relationships: []
      }
      memory_book_deletion_objects: {
        Row: {
          attempts: number
          book_id: string
          last_error: string | null
          object_key: string
          provider: string
          state: string
          verified_at: string | null
          versions: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          book_id: string
          last_error?: string | null
          object_key: string
          provider: string
          state?: string
          verified_at?: string | null
          versions?: NonNullable<Json>
        }
        Update: {
          attempts?: number
          book_id?: string
          last_error?: string | null
          object_key?: string
          provider?: string
          state?: string
          verified_at?: string | null
          versions?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_deletion_objects_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_designs: {
        Row: {
          book_id: string
          bucket: string
          created_at: string
          id: string
          path: string
          prompt: string | null
          source: string
          stage: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          book_id: string
          bucket: string
          created_at?: string
          id?: string
          path: string
          prompt?: string | null
          source?: string
          stage: string
          user_id: string
        }
        Update: {
          book_id?: string
          bucket?: string
          created_at?: string
          id?: string
          path?: string
          prompt?: string | null
          source?: string
          stage?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_designs_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_generation_purchases: {
        Row: {
          book_id: string
          created_at: string
          credits: number
          generations: number
          id: string
          purchase_key: string
          stage: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          book_id: string
          created_at?: string
          credits: number
          generations: number
          id?: string
          purchase_key: string
          stage: string
          user_id: string
        }
        Update: {
          book_id?: string
          created_at?: string
          credits?: number
          generations?: number
          id?: string
          purchase_key?: string
          stage?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_generation_purchases_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_improve_packs: {
        Row: {
          book_id: string
          created_at: string
          credits: number
          id: string
          purchase_key: string
          user_id: string
          variants: number
        }
        ComputedFields: never
        Insert: {
          book_id: string
          created_at?: string
          credits: number
          id?: string
          purchase_key: string
          user_id: string
          variants: number
        }
        Update: {
          book_id?: string
          created_at?: string
          credits?: number
          id?: string
          purchase_key?: string
          user_id?: string
          variants?: number
        }
        Relationships: []
      }
      memory_book_leaf_purchases: {
        Row: {
          book_id: string
          created_at: string
          credits: number
          id: string
          kind: string
          purchase_key: string
          user_id: string
          video_added: boolean
        }
        ComputedFields: never
        Insert: {
          book_id: string
          created_at?: string
          credits: number
          id?: string
          kind: string
          purchase_key: string
          user_id: string
          video_added?: boolean
        }
        Update: {
          book_id?: string
          created_at?: string
          credits?: number
          id?: string
          kind?: string
          purchase_key?: string
          user_id?: string
          video_added?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_leaf_purchases_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_materials: {
        Row: {
          accepted_finished_at: string | null
          book_id: string
          bucket: string
          created_at: string
          duration_seconds: number | null
          file_name: string | null
          id: string
          kind: string
          mime_type: string | null
          path: string
          prepared_from_material_id: string | null
          size_bytes: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          accepted_finished_at?: string | null
          book_id: string
          bucket: string
          created_at?: string
          duration_seconds?: number | null
          file_name?: string | null
          id?: string
          kind: string
          mime_type?: string | null
          path: string
          prepared_from_material_id?: string | null
          size_bytes?: number | null
          user_id: string
        }
        Update: {
          accepted_finished_at?: string | null
          book_id?: string
          bucket?: string
          created_at?: string
          duration_seconds?: number | null
          file_name?: string | null
          id?: string
          kind?: string
          mime_type?: string | null
          path?: string
          prepared_from_material_id?: string | null
          size_bytes?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_materials_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_book_materials_prepared_from_material_id_fkey"
            columns: ["prepared_from_material_id"]
            isOneToOne: false
            referencedRelation: "memory_book_materials"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_music_claims: {
        Row: {
          book_id: string
          claim_key: string
          created_at: string
          credits: number
          id: string
          mode: string
          paid_bonus: number | null
          paid_purchased: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          book_id: string
          claim_key: string
          created_at?: string
          credits?: number
          id?: string
          mode: string
          paid_bonus?: number | null
          paid_purchased?: number | null
          user_id: string
        }
        Update: {
          book_id?: string
          claim_key?: string
          created_at?: string
          credits?: number
          id?: string
          mode?: string
          paid_bonus?: number | null
          paid_purchased?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_music_claims_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_music_variants: {
        Row: {
          book_id: string
          bucket: string
          created_at: string
          duration_seconds: number
          id: string
          music_operation_id: string | null
          path: string
          prompt: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          book_id: string
          bucket: string
          created_at?: string
          duration_seconds?: number
          id?: string
          music_operation_id?: string | null
          path: string
          prompt?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          book_id?: string
          bucket?: string
          created_at?: string
          duration_seconds?: number
          id?: string
          music_operation_id?: string | null
          path?: string
          prompt?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_music_variants_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_book_music_variants_music_operation_id_fkey"
            columns: ["music_operation_id"]
            isOneToOne: false
            referencedRelation: "music_generation_operations"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_page_backgrounds: {
        Row: {
          book_id: string
          bucket: string
          created_at: string
          id: string
          page_index: number
          path: string
          prompt: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          book_id: string
          bucket: string
          created_at?: string
          id?: string
          page_index: number
          path: string
          prompt?: string
          user_id: string
        }
        Update: {
          book_id?: string
          bucket?: string
          created_at?: string
          id?: string
          page_index?: number
          path?: string
          prompt?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_page_backgrounds_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_page_improvements: {
        Row: {
          book_id: string
          claim_key: string
          created_at: string
          credits: number
          id: string
          mode: string
          page_index: number
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          book_id: string
          claim_key: string
          created_at?: string
          credits?: number
          id?: string
          mode: string
          page_index: number
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          book_id?: string
          claim_key?: string
          created_at?: string
          credits?: number
          id?: string
          mode?: string
          page_index?: number
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_page_improvements_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_pages: {
        Row: {
          background_bucket: string | null
          background_path: string | null
          book_id: string
          content_type: string
          created_at: string
          decorations: NonNullable<Json>
          frame: NonNullable<Json>
          id: string
          improve_included_used: boolean
          improve_paid_count: number
          improve_prompt: string | null
          layout: string | null
          page_index: number
          slots: NonNullable<Json>
          text_content: string | null
          text_design: NonNullable<Json>
          updated_at: string
          user_id: string
          video_frame: Json | null
          video_material_id: string | null
        }
        ComputedFields: never
        Insert: {
          background_bucket?: string | null
          background_path?: string | null
          book_id: string
          content_type?: string
          created_at?: string
          decorations?: NonNullable<Json>
          frame?: NonNullable<Json>
          id?: string
          improve_included_used?: boolean
          improve_paid_count?: number
          improve_prompt?: string | null
          layout?: string | null
          page_index: number
          slots?: NonNullable<Json>
          text_content?: string | null
          text_design?: NonNullable<Json>
          updated_at?: string
          user_id: string
          video_frame?: Json | null
          video_material_id?: string | null
        }
        Update: {
          background_bucket?: string | null
          background_path?: string | null
          book_id?: string
          content_type?: string
          created_at?: string
          decorations?: NonNullable<Json>
          frame?: NonNullable<Json>
          id?: string
          improve_included_used?: boolean
          improve_paid_count?: number
          improve_prompt?: string | null
          layout?: string | null
          page_index?: number
          slots?: NonNullable<Json>
          text_content?: string | null
          text_design?: NonNullable<Json>
          updated_at?: string
          user_id?: string
          video_frame?: Json | null
          video_material_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_pages_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_book_pages_video_material_id_fkey"
            columns: ["video_material_id"]
            isOneToOne: false
            referencedRelation: "memory_book_materials"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_projects: {
        Row: {
          back_cover_design_id: string | null
          back_cover_overridden: boolean
          completed_at: string | null
          completion_method: string | null
          cover_generations_allowed: number
          cover_generations_used: number
          cover_prompt: string | null
          created_at: string
          credits_spent: number
          design_stage: string
          expires_at: string
          id: string
          improve_pack_remaining: number
          internal_pages: number
          last_page: number | null
          last_view: string | null
          leaf_generations_allowed: number
          leaf_generations_used: number
          leaf_order: Json | null
          leaf_prompt: string | null
          leaves: number
          music_enabled: boolean
          music_included_used: number
          music_source: string | null
          music_track_bucket: string | null
          music_track_id: string | null
          music_track_path: string | null
          music_track_title: string | null
          music_variant_id: string | null
          music_volume: number
          package_code: string
          purchase_key: string
          retention_expires_at: string | null
          selected_cover_id: string | null
          selected_leaf_id: string | null
          status: string
          storage_version: number | null
          updated_at: string
          user_id: string
          video_capacity: number
          working_cleaned_at: string | null
        }
        ComputedFields: never
        Insert: {
          back_cover_design_id?: string | null
          back_cover_overridden?: boolean
          completed_at?: string | null
          completion_method?: string | null
          cover_generations_allowed?: number
          cover_generations_used?: number
          cover_prompt?: string | null
          created_at?: string
          credits_spent?: number
          design_stage?: string
          expires_at?: string
          id?: string
          improve_pack_remaining?: number
          internal_pages: number
          last_page?: number | null
          last_view?: string | null
          leaf_generations_allowed?: number
          leaf_generations_used?: number
          leaf_order?: Json | null
          leaf_prompt?: string | null
          leaves: number
          music_enabled?: boolean
          music_included_used?: number
          music_source?: string | null
          music_track_bucket?: string | null
          music_track_id?: string | null
          music_track_path?: string | null
          music_track_title?: string | null
          music_variant_id?: string | null
          music_volume?: number
          package_code: string
          purchase_key: string
          retention_expires_at?: string | null
          selected_cover_id?: string | null
          selected_leaf_id?: string | null
          status?: string
          storage_version?: number | null
          updated_at?: string
          user_id: string
          video_capacity: number
          working_cleaned_at?: string | null
        }
        Update: {
          back_cover_design_id?: string | null
          back_cover_overridden?: boolean
          completed_at?: string | null
          completion_method?: string | null
          cover_generations_allowed?: number
          cover_generations_used?: number
          cover_prompt?: string | null
          created_at?: string
          credits_spent?: number
          design_stage?: string
          expires_at?: string
          id?: string
          improve_pack_remaining?: number
          internal_pages?: number
          last_page?: number | null
          last_view?: string | null
          leaf_generations_allowed?: number
          leaf_generations_used?: number
          leaf_order?: Json | null
          leaf_prompt?: string | null
          leaves?: number
          music_enabled?: boolean
          music_included_used?: number
          music_source?: string | null
          music_track_bucket?: string | null
          music_track_id?: string | null
          music_track_path?: string | null
          music_track_title?: string | null
          music_variant_id?: string | null
          music_volume?: number
          package_code?: string
          purchase_key?: string
          retention_expires_at?: string | null
          selected_cover_id?: string | null
          selected_leaf_id?: string | null
          status?: string
          storage_version?: number | null
          updated_at?: string
          user_id?: string
          video_capacity?: number
          working_cleaned_at?: string | null
        }
        Relationships: []
      }
      memory_book_recovery: {
        Row: {
          attempts: number
          book_id: string
          deleted_at: string | null
          deletion_approved: boolean
          disposable: boolean
          effective_expires_at: string | null
          inventory: NonNullable<Json>
          inventory_ready: boolean
          last_error: string | null
          lease_token: string | null
          lease_until: string | null
          next_attempt_at: string | null
          protected: boolean
          protection_reason: string | null
          reserve_started_at: string | null
          reserve_until: string | null
          state: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          book_id: string
          deleted_at?: string | null
          deletion_approved?: boolean
          disposable?: boolean
          effective_expires_at?: string | null
          inventory?: NonNullable<Json>
          inventory_ready?: boolean
          last_error?: string | null
          lease_token?: string | null
          lease_until?: string | null
          next_attempt_at?: string | null
          protected?: boolean
          protection_reason?: string | null
          reserve_started_at?: string | null
          reserve_until?: string | null
          state?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          attempts?: number
          book_id?: string
          deleted_at?: string | null
          deletion_approved?: boolean
          disposable?: boolean
          effective_expires_at?: string | null
          inventory?: NonNullable<Json>
          inventory_ready?: boolean
          last_error?: string | null
          lease_token?: string | null
          lease_until?: string | null
          next_attempt_at?: string | null
          protected?: boolean
          protection_reason?: string | null
          reserve_started_at?: string | null
          reserve_until?: string | null
          state?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_recovery_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: true
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_recovery_events: {
        Row: {
          actor_id: string | null
          book_id: string | null
          created_at: string
          details: NonNullable<Json>
          id: string
          kind: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          book_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          id?: string
          kind: string
          user_id?: string | null
        }
        Update: {
          actor_id?: string | null
          book_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          id?: string
          kind?: string
          user_id?: string | null
        }
        Relationships: []
      }
      memory_book_recovery_protections: {
        Row: {
          book_id: string
          reason: string
        }
        ComputedFields: never
        Insert: {
          book_id: string
          reason: string
        }
        Update: {
          book_id?: string
          reason?: string
        }
        Relationships: []
      }
      memory_book_recovery_settings: {
        Row: {
          deletion_enabled: boolean
          deletion_paused: boolean
          id: boolean
          reserve_enabled: boolean
          restoration_credits: number | null
          restoration_enabled: boolean
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          deletion_enabled?: boolean
          deletion_paused?: boolean
          id?: boolean
          reserve_enabled?: boolean
          restoration_credits?: number | null
          restoration_enabled?: boolean
          updated_at?: string
          version?: number
        }
        Update: {
          deletion_enabled?: boolean
          deletion_paused?: boolean
          id?: boolean
          reserve_enabled?: boolean
          restoration_credits?: number | null
          restoration_enabled?: boolean
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      memory_book_renewal_cycles: {
        Row: {
          book_id: string
          created_at: string
          credits: number
          cycle_end: string
          new_expires_at: string
          purchase_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          book_id: string
          created_at?: string
          credits: number
          cycle_end: string
          new_expires_at: string
          purchase_id: string
          user_id: string
        }
        Update: {
          book_id?: string
          created_at?: string
          credits?: number
          cycle_end?: string
          new_expires_at?: string
          purchase_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_renewal_cycles_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_book_renewal_cycles_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: true
            referencedRelation: "memory_book_storage_purchases"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_renewal_dispatch_config: {
        Row: {
          enabled: boolean
          id: boolean
          secret: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          id?: boolean
          secret: string
        }
        Update: {
          enabled?: boolean
          id?: boolean
          secret?: string
        }
        Relationships: []
      }
      memory_book_renewal_events: {
        Row: {
          book_id: string
          created_at: string
          details: NonNullable<Json>
          id: string
          kind: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          book_id: string
          created_at?: string
          details?: NonNullable<Json>
          id?: string
          kind: string
          user_id: string
        }
        Update: {
          book_id?: string
          created_at?: string
          details?: NonNullable<Json>
          id?: string
          kind?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_renewal_events_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_restorations: {
        Row: {
          book_id: string
          consent_at: string
          created_at: string
          id: string
          last_error: string | null
          lease_until: string
          offer_code: string
          quoted_fee: number
          quoted_storage: number
          request_key: string
          result: Json | null
          state: string
          user_id: string
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          book_id: string
          consent_at?: string
          created_at?: string
          id?: string
          last_error?: string | null
          lease_until?: string
          offer_code: string
          quoted_fee: number
          quoted_storage: number
          request_key: string
          result?: Json | null
          state?: string
          user_id: string
          verified_at?: string | null
        }
        Update: {
          book_id?: string
          consent_at?: string
          created_at?: string
          id?: string
          last_error?: string | null
          lease_until?: string
          offer_code?: string
          quoted_fee?: number
          quoted_storage?: number
          request_key?: string
          result?: Json | null
          state?: string
          user_id?: string
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_restorations_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_book_restorations_offer_code_fkey"
            columns: ["offer_code"]
            isOneToOne: false
            referencedRelation: "memory_book_storage_offers"
            referencedColumns: ["code"]
          },
        ]
      }
      memory_book_shares: {
        Row: {
          active: boolean
          book_id: string
          created_at: string
          disabled_at: string | null
          id: string
          token: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          book_id: string
          created_at?: string
          disabled_at?: string | null
          id?: string
          token: string
          user_id: string
        }
        Update: {
          active?: boolean
          book_id?: string
          created_at?: string
          disabled_at?: string | null
          id?: string
          token?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_shares_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_storage_extensions: {
        Row: {
          book_id: string
          created_at: string
          credits: number
          days: number
          expires_at: string
          extend_key: string
          id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          book_id: string
          created_at?: string
          credits: number
          days: number
          expires_at: string
          extend_key: string
          id?: string
          user_id: string
        }
        Update: {
          book_id?: string
          created_at?: string
          credits?: number
          days?: number
          expires_at?: string
          extend_key?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_storage_extensions_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_storage_offer_audit: {
        Row: {
          changed_at: string
          changed_by: string
          code: string
          id: string
          new_credits: number | null
          new_enabled: boolean | null
          old_credits: number | null
          old_enabled: boolean | null
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by: string
          code: string
          id?: string
          new_credits?: number | null
          new_enabled?: boolean | null
          old_credits?: number | null
          old_enabled?: boolean | null
        }
        Update: {
          changed_at?: string
          changed_by?: string
          code?: string
          id?: string
          new_credits?: number | null
          new_enabled?: boolean | null
          old_credits?: number | null
          old_enabled?: boolean | null
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_storage_offer_audit_code_fkey"
            columns: ["code"]
            isOneToOne: false
            referencedRelation: "memory_book_storage_offers"
            referencedColumns: ["code"]
          },
        ]
      }
      memory_book_storage_offers: {
        Row: {
          code: string
          credits: number | null
          duration_days: number
          duration_months: number
          enabled: boolean
          service: string
          sort_order: number
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          code: string
          credits?: number | null
          duration_days?: number
          duration_months?: number
          enabled?: boolean
          service: string
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          code?: string
          credits?: number | null
          duration_days?: number
          duration_months?: number
          enabled?: boolean
          service?: string
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      memory_book_storage_operations: {
        Row: {
          activated_at: string | null
          book_id: string
          cleanup_completed_at: string | null
          cleanup_deleted_backup: number
          cleanup_deleted_primary: number
          cleanup_last_success_at: string | null
          cleanup_next_at: string | null
          cleanup_remaining: number | null
          cleanup_results: NonNullable<Json>
          cleanup_retry_count: number
          cleanup_total: number | null
          created_at: string
          cursor: number
          emergency_until: string | null
          kind: string
          last_error: string | null
          lease_token: string | null
          lease_until: string | null
          manifest: NonNullable<Json>
          method: string
          snapshot: Json | null
          stage: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          book_id: string
          cleanup_completed_at?: string | null
          cleanup_deleted_backup?: number
          cleanup_deleted_primary?: number
          cleanup_last_success_at?: string | null
          cleanup_next_at?: string | null
          cleanup_remaining?: number | null
          cleanup_results?: NonNullable<Json>
          cleanup_retry_count?: number
          cleanup_total?: number | null
          created_at?: string
          cursor?: number
          emergency_until?: string | null
          kind: string
          last_error?: string | null
          lease_token?: string | null
          lease_until?: string | null
          manifest?: NonNullable<Json>
          method?: string
          snapshot?: Json | null
          stage?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          activated_at?: string | null
          book_id?: string
          cleanup_completed_at?: string | null
          cleanup_deleted_backup?: number
          cleanup_deleted_primary?: number
          cleanup_last_success_at?: string | null
          cleanup_next_at?: string | null
          cleanup_remaining?: number | null
          cleanup_results?: NonNullable<Json>
          cleanup_retry_count?: number
          cleanup_total?: number | null
          created_at?: string
          cursor?: number
          emergency_until?: string | null
          kind?: string
          last_error?: string | null
          lease_token?: string | null
          lease_until?: string | null
          manifest?: NonNullable<Json>
          method?: string
          snapshot?: Json | null
          stage?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_storage_operations_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: true
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_storage_purchases: {
        Row: {
          book_id: string
          created_at: string
          credits: number
          id: string
          new_expires_at: string
          offer_code: string
          previous_expires_at: string | null
          purchase_key: string
          service: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          book_id: string
          created_at?: string
          credits: number
          id?: string
          new_expires_at: string
          offer_code: string
          previous_expires_at?: string | null
          purchase_key: string
          service: string
          user_id: string
        }
        Update: {
          book_id?: string
          created_at?: string
          credits?: number
          id?: string
          new_expires_at?: string
          offer_code?: string
          previous_expires_at?: string | null
          purchase_key?: string
          service?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_storage_purchases_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_book_storage_purchases_offer_code_fkey"
            columns: ["offer_code"]
            isOneToOne: false
            referencedRelation: "memory_book_storage_offers"
            referencedColumns: ["code"]
          },
        ]
      }
      memory_book_storage_retention: {
        Row: {
          book_id: string
          created_at: string
          delete_after: string | null
          id: string
          note: string | null
          provider: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          book_id: string
          created_at?: string
          delete_after?: string | null
          id?: string
          note?: string | null
          provider: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          book_id?: string
          created_at?: string
          delete_after?: string | null
          id?: string
          note?: string | null
          provider?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_storage_retention_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_video_edits: {
        Row: {
          book_id: string
          created_at: string
          fragments: NonNullable<Json>
          id: string
          source_material_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          book_id: string
          created_at?: string
          fragments?: NonNullable<Json>
          id?: string
          source_material_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          book_id?: string
          created_at?: string
          fragments?: NonNullable<Json>
          id?: string
          source_material_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_video_edits_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_book_video_edits_source_material_id_fkey"
            columns: ["source_material_id"]
            isOneToOne: false
            referencedRelation: "memory_book_materials"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_book_video_jobs: {
        Row: {
          book_id: string
          completed_at: string | null
          fragments: NonNullable<Json>
          id: string
          last_error: Json | null
          lease_until: string | null
          material_id: string | null
          output_path: string
          output_result: Json | null
          provider: string
          provider_job_id: string | null
          source_material_id: string
          started_at: string
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          book_id: string
          completed_at?: string | null
          fragments?: NonNullable<Json>
          id?: string
          last_error?: Json | null
          lease_until?: string | null
          material_id?: string | null
          output_path: string
          output_result?: Json | null
          provider?: string
          provider_job_id?: string | null
          source_material_id: string
          started_at?: string
          status?: string
          user_id: string
        }
        Update: {
          book_id?: string
          completed_at?: string | null
          fragments?: NonNullable<Json>
          id?: string
          last_error?: Json | null
          lease_until?: string | null
          material_id?: string | null
          output_path?: string
          output_result?: Json | null
          provider?: string
          provider_job_id?: string | null
          source_material_id?: string
          started_at?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_book_video_jobs_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "memory_book_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      music_generation_operations: {
        Row: {
          charge_txn_id: string | null
          completed_at: string | null
          cost_usd: number | null
          created_at: string
          dispatch_count: number
          duration_seconds: number | null
          error_code: string | null
          files_deleted_at: string | null
          id: string
          is_repeat: boolean | null
          lease_token: string | null
          lease_until: string | null
          next_attempt_at: string
          order_id: string | null
          origin: string
          owner_user_id: string
          price_snapshot: number | null
          product: string
          product_order_id: string | null
          provider_order: NonNullable<Json>
          refund_attempts: number
          refund_error: string | null
          refund_next_attempt_at: string
          refund_txn_id: string | null
          request: NonNullable<Json>
          request_key: string
          sequence_no: number | null
          sha256: string | null
          size_bytes: number | null
          status: string
          storage_bucket: string | null
          storage_path: string | null
          submission_provider: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          charge_txn_id?: string | null
          completed_at?: string | null
          cost_usd?: number | null
          created_at?: string
          dispatch_count?: number
          duration_seconds?: number | null
          error_code?: string | null
          files_deleted_at?: string | null
          id?: string
          is_repeat?: boolean | null
          lease_token?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          order_id?: string | null
          origin: string
          owner_user_id: string
          price_snapshot?: number | null
          product?: string
          product_order_id?: string | null
          provider_order: NonNullable<Json>
          refund_attempts?: number
          refund_error?: string | null
          refund_next_attempt_at?: string
          refund_txn_id?: string | null
          request: NonNullable<Json>
          request_key: string
          sequence_no?: number | null
          sha256?: string | null
          size_bytes?: number | null
          status?: string
          storage_bucket?: string | null
          storage_path?: string | null
          submission_provider?: string | null
          updated_at?: string
        }
        Update: {
          charge_txn_id?: string | null
          completed_at?: string | null
          cost_usd?: number | null
          created_at?: string
          dispatch_count?: number
          duration_seconds?: number | null
          error_code?: string | null
          files_deleted_at?: string | null
          id?: string
          is_repeat?: boolean | null
          lease_token?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          order_id?: string | null
          origin?: string
          owner_user_id?: string
          price_snapshot?: number | null
          product?: string
          product_order_id?: string | null
          provider_order?: NonNullable<Json>
          refund_attempts?: number
          refund_error?: string | null
          refund_next_attempt_at?: string
          refund_txn_id?: string | null
          request?: NonNullable<Json>
          request_key?: string
          sequence_no?: number | null
          sha256?: string | null
          size_bytes?: number | null
          status?: string
          storage_bucket?: string | null
          storage_path?: string | null
          submission_provider?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "music_generation_operations_charge_txn_id_fkey"
            columns: ["charge_txn_id"]
            isOneToOne: false
            referencedRelation: "credit_transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "music_generation_operations_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "user_card_attempt_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "music_generation_operations_refund_txn_id_fkey"
            columns: ["refund_txn_id"]
            isOneToOne: false
            referencedRelation: "credit_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      music_processing_limits: {
        Row: {
          id: boolean
          mp4_concurrency: number
          music_batch: number
          provider_cost_cap_usd: number | null
          replicate_concurrency: number
          runware_concurrency: number
          submission_day: string
          submissions_per_day: number
          submissions_reserved: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          id?: boolean
          mp4_concurrency?: number
          music_batch?: number
          provider_cost_cap_usd?: number | null
          replicate_concurrency?: number
          runware_concurrency?: number
          submission_day?: string
          submissions_per_day?: number
          submissions_reserved?: number
          updated_at?: string
        }
        Update: {
          id?: boolean
          mp4_concurrency?: number
          music_batch?: number
          provider_cost_cap_usd?: number | null
          replicate_concurrency?: number
          runware_concurrency?: number
          submission_day?: string
          submissions_per_day?: number
          submissions_reserved?: number
          updated_at?: string
        }
        Relationships: []
      }
      music_provider_attempts: {
        Row: {
          adapter: Json | null
          attempt: number
          audio_url: string | null
          completed_at: string | null
          cost_usd: number | null
          created_at: string
          error_code: string | null
          generator_key: string
          id: string
          model: string
          operation_id: string
          provider: string
          provider_task_id: string | null
          status: string
          task_uuid: string
        }
        ComputedFields: never
        Insert: {
          adapter?: Json | null
          attempt: number
          audio_url?: string | null
          completed_at?: string | null
          cost_usd?: number | null
          created_at?: string
          error_code?: string | null
          generator_key: string
          id?: string
          model: string
          operation_id: string
          provider: string
          provider_task_id?: string | null
          status: string
          task_uuid?: string
        }
        Update: {
          adapter?: Json | null
          attempt?: number
          audio_url?: string | null
          completed_at?: string | null
          cost_usd?: number | null
          created_at?: string
          error_code?: string | null
          generator_key?: string
          id?: string
          model?: string
          operation_id?: string
          provider?: string
          provider_task_id?: string | null
          status?: string
          task_uuid?: string
        }
        Relationships: [
          {
            foreignKeyName: "music_provider_attempts_operation_id_fkey"
            columns: ["operation_id"]
            isOneToOne: false
            referencedRelation: "music_generation_operations"
            referencedColumns: ["id"]
          },
        ]
      }
      music_provider_capacity: {
        Row: {
          last_product: string | null
          pause_reason: string | null
          paused_until: string | null
          provider: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          last_product?: string | null
          pause_reason?: string | null
          paused_until?: string | null
          provider: string
          updated_at?: string
        }
        Update: {
          last_product?: string | null
          pause_reason?: string | null
          paused_until?: string | null
          provider?: string
          updated_at?: string
        }
        Relationships: []
      }
      music_queue_signal: {
        Row: {
          desired_state: string
          external_reason: string | null
          id: boolean
          last_callback_at: string | null
          last_callback_result: string | null
          next_attempt_at: string | null
          revision: number
          schedule_interval_seconds: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          desired_state?: string
          external_reason?: string | null
          id?: boolean
          last_callback_at?: string | null
          last_callback_result?: string | null
          next_attempt_at?: string | null
          revision?: number
          schedule_interval_seconds?: number | null
          updated_at?: string
        }
        Update: {
          desired_state?: string
          external_reason?: string | null
          id?: boolean
          last_callback_at?: string | null
          last_callback_result?: string | null
          next_attempt_at?: string | null
          revision?: number
          schedule_interval_seconds?: number | null
          updated_at?: string
        }
        Relationships: []
      }
      music_runtime_state: {
        Row: {
          customer_enabled: boolean
          dispatch_enabled: boolean
          dispatch_endpoint: string | null
          dispatch_secret: string
          generation_enabled: boolean
          id: boolean
          library_enabled: boolean
          mp4_enabled: boolean
          pause_reason: string | null
          processing_lease_token: string | null
          processing_lease_until: string | null
          rate_limit_count: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          customer_enabled?: boolean
          dispatch_enabled?: boolean
          dispatch_endpoint?: string | null
          dispatch_secret?: string
          generation_enabled?: boolean
          id?: boolean
          library_enabled?: boolean
          mp4_enabled?: boolean
          pause_reason?: string | null
          processing_lease_token?: string | null
          processing_lease_until?: string | null
          rate_limit_count?: number
          updated_at?: string
        }
        Update: {
          customer_enabled?: boolean
          dispatch_enabled?: boolean
          dispatch_endpoint?: string | null
          dispatch_secret?: string
          generation_enabled?: boolean
          id?: boolean
          library_enabled?: boolean
          mp4_enabled?: boolean
          pause_reason?: string | null
          processing_lease_token?: string | null
          processing_lease_until?: string | null
          rate_limit_count?: number
          updated_at?: string
        }
        Relationships: []
      }
      music_tracks: {
        Row: {
          category: string
          created_at: string
          created_by: string | null
          duration_seconds: number
          id: string
          is_active: boolean
          sort_order: number
          storage_bucket: string
          storage_path: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category?: string
          created_at?: string
          created_by?: string | null
          duration_seconds?: number
          id?: string
          is_active?: boolean
          sort_order?: number
          storage_bucket?: string
          storage_path: string
          title: string
          updated_at?: string
        }
        Update: {
          category?: string
          created_at?: string
          created_by?: string | null
          duration_seconds?: number
          id?: string
          is_active?: boolean
          sort_order?: number
          storage_bucket?: string
          storage_path?: string
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      notification_jobs: {
        Row: {
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at: string
          dedupe_key: string | null
          id: string
          notification_type: string
          payload: NonNullable<Json>
          read_at: string | null
          scheduled_for: string | null
          sent_at: string | null
          status: Database["public"]["Enums"]["notification_status"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          dedupe_key?: string | null
          id?: string
          notification_type: string
          payload?: NonNullable<Json>
          read_at?: string | null
          scheduled_for?: string | null
          sent_at?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          updated_at?: string
          user_id: string
        }
        Update: {
          channel?: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          dedupe_key?: string | null
          id?: string
          notification_type?: string
          payload?: NonNullable<Json>
          read_at?: string | null
          scheduled_for?: string | null
          sent_at?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      notification_logs: {
        Row: {
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at: string
          error_message: string | null
          id: string
          metadata: NonNullable<Json>
          notification_job_id: string | null
          provider_reference: string | null
          status: Database["public"]["Enums"]["notification_status"]
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          error_message?: string | null
          id?: string
          metadata?: NonNullable<Json>
          notification_job_id?: string | null
          provider_reference?: string | null
          status: Database["public"]["Enums"]["notification_status"]
          user_id?: string | null
        }
        Update: {
          channel?: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          error_message?: string | null
          id?: string
          metadata?: NonNullable<Json>
          notification_job_id?: string | null
          provider_reference?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notification_logs_notification_job_id_fkey"
            columns: ["notification_job_id"]
            isOneToOne: false
            referencedRelation: "notification_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_preferences: {
        Row: {
          created_at: string
          email_enabled: boolean
          id: string
          in_app_enabled: boolean
          preferences: NonNullable<Json>
          push_enabled: boolean
          sms_enabled: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email_enabled?: boolean
          id?: string
          in_app_enabled?: boolean
          preferences?: NonNullable<Json>
          push_enabled?: boolean
          sms_enabled?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          email_enabled?: boolean
          id?: string
          in_app_enabled?: boolean
          preferences?: NonNullable<Json>
          push_enabled?: boolean
          sms_enabled?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      order_participants: {
        Row: {
          created_at: string
          display_name: string | null
          id: string
          is_minor: boolean
          linked_media_asset_id: string | null
          notes: string | null
          order_id: string
          participant_role: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_name?: string | null
          id?: string
          is_minor?: boolean
          linked_media_asset_id?: string | null
          notes?: string | null
          order_id: string
          participant_role: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          id?: string
          is_minor?: boolean
          linked_media_asset_id?: string | null
          notes?: string | null
          order_id?: string
          participant_role?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_participants_linked_media_asset_id_fkey"
            columns: ["linked_media_asset_id"]
            isOneToOne: false
            referencedRelation: "media_assets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_participants_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          cancelled_at: string | null
          completed_at: string | null
          configuration: NonNullable<Json>
          created_at: string
          credits_charged: number
          credits_reserved: number
          currency: string | null
          customer_prompt: string | null
          customer_text: string | null
          delivery_method: string | null
          duration_seconds: number | null
          estimated_completion_at: string | null
          id: string
          monetary_amount: number | null
          order_number: string
          priority_level: number
          product_type: string
          queue_position: number | null
          recipient_data: NonNullable<Json>
          requested_language: string | null
          scheduled_delivery_at: string | null
          source_language: string | null
          status: Database["public"]["Enums"]["order_status"]
          title: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          cancelled_at?: string | null
          completed_at?: string | null
          configuration?: NonNullable<Json>
          created_at?: string
          credits_charged?: number
          credits_reserved?: number
          currency?: string | null
          customer_prompt?: string | null
          customer_text?: string | null
          delivery_method?: string | null
          duration_seconds?: number | null
          estimated_completion_at?: string | null
          id?: string
          monetary_amount?: number | null
          order_number?: string
          priority_level?: number
          product_type: string
          queue_position?: number | null
          recipient_data?: NonNullable<Json>
          requested_language?: string | null
          scheduled_delivery_at?: string | null
          source_language?: string | null
          status?: Database["public"]["Enums"]["order_status"]
          title?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          cancelled_at?: string | null
          completed_at?: string | null
          configuration?: NonNullable<Json>
          created_at?: string
          credits_charged?: number
          credits_reserved?: number
          currency?: string | null
          customer_prompt?: string | null
          customer_text?: string | null
          delivery_method?: string | null
          duration_seconds?: number | null
          estimated_completion_at?: string | null
          id?: string
          monetary_amount?: number | null
          order_number?: string
          priority_level?: number
          product_type?: string
          queue_position?: number | null
          recipient_data?: NonNullable<Json>
          requested_language?: string | null
          scheduled_delivery_at?: string | null
          source_language?: string | null
          status?: Database["public"]["Enums"]["order_status"]
          title?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_requested_language_fkey"
            columns: ["requested_language"]
            isOneToOne: false
            referencedRelation: "languages"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "orders_source_language_fkey"
            columns: ["source_language"]
            isOneToOne: false
            referencedRelation: "languages"
            referencedColumns: ["code"]
          },
        ]
      }
      payment_records: {
        Row: {
          amount: number
          created_at: string
          currency: string
          id: string
          order_id: string | null
          provider: string
          provider_reference: string | null
          raw_payload: NonNullable<Json>
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          currency: string
          id?: string
          order_id?: string | null
          provider: string
          provider_reference?: string | null
          raw_payload?: NonNullable<Json>
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          currency?: string
          id?: string
          order_id?: string | null
          provider?: string
          provider_reference?: string | null
          raw_payload?: NonNullable<Json>
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_records_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      product_music_preferences: {
        Row: {
          briefs: NonNullable<Json>
          order_id: string
          owner_user_id: string
          product: string
          selected_generation_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          briefs?: NonNullable<Json>
          order_id: string
          owner_user_id: string
          product: string
          selected_generation_id?: string | null
          updated_at?: string
        }
        Update: {
          briefs?: NonNullable<Json>
          order_id?: string
          owner_user_id?: string
          product?: string
          selected_generation_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_music_preferences_selected_generation_id_fkey"
            columns: ["selected_generation_id"]
            isOneToOne: false
            referencedRelation: "music_generation_operations"
            referencedColumns: ["id"]
          },
        ]
      }
      product_retention_settings: {
        Row: {
          enforced: boolean
          key: string
          product: string
          updated_at: string
          updated_by: string | null
          value: number | null
        }
        ComputedFields: never
        Insert: {
          enforced?: boolean
          key: string
          product: string
          updated_at?: string
          updated_by?: string | null
          value?: number | null
        }
        Update: {
          enforced?: boolean
          key?: string
          product?: string
          updated_at?: string
          updated_by?: string | null
          value?: number | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          account_status: Database["public"]["Enums"]["account_status"]
          created_at: string
          display_name: string | null
          id: string
          is_dev_test_account: boolean
          preferred_language: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_status?: Database["public"]["Enums"]["account_status"]
          created_at?: string
          display_name?: string | null
          id: string
          is_dev_test_account?: boolean
          preferred_language?: string
          updated_at?: string
        }
        Update: {
          account_status?: Database["public"]["Enums"]["account_status"]
          created_at?: string
          display_name?: string | null
          id?: string
          is_dev_test_account?: boolean
          preferred_language?: string
          updated_at?: string
        }
        Relationships: []
      }
      provider_finance_accounts: {
        Row: {
          account_ref: string | null
          adapter_key: string | null
          billing_method: string
          billing_unit: string
          created_at: string
          created_by: string | null
          currency: string
          dashboard_url: string | null
          data_source: string
          id: string
          monitoring: boolean
          provider_key: string
          provider_name: string
          rate_per_second: number | null
          receives_operations: boolean
          reference_amount: number | null
          refresh_minutes: number
          service_name: string
          sync_enabled: boolean
          updated_at: string
          updated_by: string | null
          urgent_percent: number
          version: number
          warning_percent: number
        }
        ComputedFields: never
        Insert: {
          account_ref?: string | null
          adapter_key?: string | null
          billing_method: string
          billing_unit: string
          created_at?: string
          created_by?: string | null
          currency: string
          dashboard_url?: string | null
          data_source: string
          id?: string
          monitoring?: boolean
          provider_key: string
          provider_name: string
          rate_per_second?: number | null
          receives_operations?: boolean
          reference_amount?: number | null
          refresh_minutes?: number
          service_name: string
          sync_enabled?: boolean
          updated_at?: string
          updated_by?: string | null
          urgent_percent?: number
          version?: number
          warning_percent?: number
        }
        Update: {
          account_ref?: string | null
          adapter_key?: string | null
          billing_method?: string
          billing_unit?: string
          created_at?: string
          created_by?: string | null
          currency?: string
          dashboard_url?: string | null
          data_source?: string
          id?: string
          monitoring?: boolean
          provider_key?: string
          provider_name?: string
          rate_per_second?: number | null
          receives_operations?: boolean
          reference_amount?: number | null
          refresh_minutes?: number
          service_name?: string
          sync_enabled?: boolean
          updated_at?: string
          updated_by?: string | null
          urgent_percent?: number
          version?: number
          warning_percent?: number
        }
        Relationships: []
      }
      provider_finance_adjustments: {
        Row: {
          account_id: string
          amount: number
          created_at: string
          currency: string
          effective_at: string
          id: string
          reason: string
          recorded_by: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          amount: number
          created_at?: string
          currency: string
          effective_at: string
          id?: string
          reason: string
          recorded_by: string
        }
        Update: {
          account_id?: string
          amount?: number
          created_at?: string
          currency?: string
          effective_at?: string
          id?: string
          reason?: string
          recorded_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "provider_finance_adjustments_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "provider_finance_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_finance_expense_summaries: {
        Row: {
          account_id: string
          amount: number
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          created_at: string
          currency: string
          id: string
          note: string | null
          period_from: string
          period_to: string
          recorded_by: string | null
          reference: string | null
          source: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          amount: number
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          created_at?: string
          currency: string
          id?: string
          note?: string | null
          period_from: string
          period_to: string
          recorded_by?: string | null
          reference?: string | null
          source: string
        }
        Update: {
          account_id?: string
          amount?: number
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          created_at?: string
          currency?: string
          id?: string
          note?: string | null
          period_from?: string
          period_to?: string
          recorded_by?: string | null
          reference?: string | null
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "provider_finance_expense_summaries_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "provider_finance_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_finance_readings: {
        Row: {
          account_id: string
          amount: number | null
          created_at: string
          currency: string | null
          details: NonNullable<Json>
          id: string
          kind: string
          observed_at: string
          recorded_by: string | null
          source: string | null
          unit: string | null
        }
        ComputedFields: never
        Insert: {
          account_id: string
          amount?: number | null
          created_at?: string
          currency?: string | null
          details?: NonNullable<Json>
          id?: string
          kind: string
          observed_at: string
          recorded_by?: string | null
          source?: string | null
          unit?: string | null
        }
        Update: {
          account_id?: string
          amount?: number | null
          created_at?: string
          currency?: string | null
          details?: NonNullable<Json>
          id?: string
          kind?: string
          observed_at?: string
          recorded_by?: string | null
          source?: string | null
          unit?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "provider_finance_readings_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "provider_finance_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_finance_sync: {
        Row: {
          account_id: string
          attempts: number
          errors_total: number
          last_attempt_at: string | null
          last_error_at: string | null
          last_error_code: string | null
          last_success_at: string | null
          last_trigger: string | null
          lease_token: string | null
          lease_until: string | null
          next_retry_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          attempts?: number
          errors_total?: number
          last_attempt_at?: string | null
          last_error_at?: string | null
          last_error_code?: string | null
          last_success_at?: string | null
          last_trigger?: string | null
          lease_token?: string | null
          lease_until?: string | null
          next_retry_at?: string | null
          status?: string
        }
        Update: {
          account_id?: string
          attempts?: number
          errors_total?: number
          last_attempt_at?: string | null
          last_error_at?: string | null
          last_error_code?: string | null
          last_success_at?: string | null
          last_trigger?: string | null
          lease_token?: string | null
          lease_until?: string | null
          next_retry_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "provider_finance_sync_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "provider_finance_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_finance_sync_config: {
        Row: {
          enabled: boolean
          id: boolean
          max_attempts: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          id?: boolean
          max_attempts?: number
          updated_at?: string
        }
        Update: {
          enabled?: boolean
          id?: boolean
          max_attempts?: number
          updated_at?: string
        }
        Relationships: []
      }
      provider_finance_sync_errors: {
        Row: {
          account_id: string
          code: string
          created_at: string
          id: string
          trigger: string | null
        }
        ComputedFields: never
        Insert: {
          account_id: string
          code: string
          created_at?: string
          id?: string
          trigger?: string | null
        }
        Update: {
          account_id?: string
          code?: string
          created_at?: string
          id?: string
          trigger?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "provider_finance_sync_errors_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "provider_finance_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_finance_topups: {
        Row: {
          account_id: string
          amount: number
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          created_at: string
          currency: string
          id: string
          note: string | null
          occurred_at: string
          receipt_ref: string | null
          recorded_by: string
          transaction_ref: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          amount: number
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          created_at?: string
          currency: string
          id?: string
          note?: string | null
          occurred_at: string
          receipt_ref?: string | null
          recorded_by: string
          transaction_ref: string
        }
        Update: {
          account_id?: string
          amount?: number
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          created_at?: string
          currency?: string
          id?: string
          note?: string | null
          occurred_at?: string
          receipt_ref?: string | null
          recorded_by?: string
          transaction_ref?: string
        }
        Relationships: [
          {
            foreignKeyName: "provider_finance_topups_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "provider_finance_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_finance_warning_events: {
        Row: {
          created_at: string
          event: string
          id: string
          level: string
          snapshot: NonNullable<Json>
          warning_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event: string
          id?: string
          level: string
          snapshot?: NonNullable<Json>
          warning_id: string
        }
        Update: {
          created_at?: string
          event?: string
          id?: string
          level?: string
          snapshot?: NonNullable<Json>
          warning_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "provider_finance_warning_events_warning_id_fkey"
            columns: ["warning_id"]
            isOneToOne: false
            referencedRelation: "provider_finance_warnings"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_finance_warnings: {
        Row: {
          account_id: string
          evidence_at: string | null
          first_level: string
          id: string
          kind: string
          level: string
          opened_at: string
          resolved_at: string | null
          snapshot: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          evidence_at?: string | null
          first_level: string
          id?: string
          kind: string
          level: string
          opened_at?: string
          resolved_at?: string | null
          snapshot?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          account_id?: string
          evidence_at?: string | null
          first_level?: string
          id?: string
          kind?: string
          level?: string
          opened_at?: string
          resolved_at?: string | null
          snapshot?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "provider_finance_warnings_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "provider_finance_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_operation_expenses: {
        Row: {
          amount: number | null
          basis: string | null
          created_at: string
          currency: string | null
          engine: string | null
          id: string
          occurred_at: string
          operation_id: string | null
          operation_key: string
          product: string
          provider: string | null
          quantity: number | null
          rate: number | null
          rate_unit: string | null
          service: string | null
          source: string
          unit: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          basis?: string | null
          created_at?: string
          currency?: string | null
          engine?: string | null
          id?: string
          occurred_at?: string
          operation_id?: string | null
          operation_key: string
          product?: string
          provider?: string | null
          quantity?: number | null
          rate?: number | null
          rate_unit?: string | null
          service?: string | null
          source: string
          unit?: string | null
        }
        Update: {
          amount?: number | null
          basis?: string | null
          created_at?: string
          currency?: string | null
          engine?: string | null
          id?: string
          occurred_at?: string
          operation_id?: string | null
          operation_key?: string
          product?: string
          provider?: string | null
          quantity?: number | null
          rate?: number | null
          rate_unit?: string | null
          service?: string | null
          source?: string
          unit?: string | null
        }
        Relationships: []
      }
      pvg_deferred_file_removals: {
        Row: {
          attempts: number
          bucket: string
          id: string
          last_error: string | null
          owner_id: string | null
          path: string
          project_id: string | null
          reason: string
          removed_at: string | null
          requested_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          bucket: string
          id?: string
          last_error?: string | null
          owner_id?: string | null
          path: string
          project_id?: string | null
          reason?: string
          removed_at?: string | null
          requested_at?: string
        }
        Update: {
          attempts?: number
          bucket?: string
          id?: string
          last_error?: string | null
          owner_id?: string | null
          path?: string
          project_id?: string | null
          reason?: string
          removed_at?: string | null
          requested_at?: string
        }
        Relationships: []
      }
      pvg_dispatch_config: {
        Row: {
          callback_base_url: string | null
          enabled: boolean
          id: boolean
          pvg_new_cleanup_enabled: boolean
          secret: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          callback_base_url?: string | null
          enabled?: boolean
          id?: boolean
          pvg_new_cleanup_enabled?: boolean
          secret?: string
          updated_at?: string
        }
        Update: {
          callback_base_url?: string | null
          enabled?: boolean
          id?: boolean
          pvg_new_cleanup_enabled?: boolean
          secret?: string
          updated_at?: string
        }
        Relationships: []
      }
      pvg_listening_attempts: {
        Row: {
          created_at: string
          dismissed_at: string | null
          heard_text: string | null
          id: string
          job_id: string | null
          language: string | null
          owner_id: string
          project_id: string | null
          prompt_key: string
          removal_attempts: number
          removal_error: string | null
          sample_bucket: string | null
          sample_path: string | null
          sample_removed_at: string | null
          sample_state: string
          settled_at: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dismissed_at?: string | null
          heard_text?: string | null
          id: string
          job_id?: string | null
          language?: string | null
          owner_id: string
          project_id?: string | null
          prompt_key?: string
          removal_attempts?: number
          removal_error?: string | null
          sample_bucket?: string | null
          sample_path?: string | null
          sample_removed_at?: string | null
          sample_state?: string
          settled_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          dismissed_at?: string | null
          heard_text?: string | null
          id?: string
          job_id?: string | null
          language?: string | null
          owner_id?: string
          project_id?: string | null
          prompt_key?: string
          removal_attempts?: number
          removal_error?: string | null
          sample_bucket?: string | null
          sample_path?: string | null
          sample_removed_at?: string | null
          sample_state?: string
          settled_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      pvg_media_dependencies: {
        Row: {
          bucket: string
          created_at: string
          id: string
          owner_id: string
          path: string
          project_id: string
          released_at: string | null
          role: string
          video_id: string
        }
        ComputedFields: never
        Insert: {
          bucket: string
          created_at?: string
          id?: string
          owner_id: string
          path: string
          project_id: string
          released_at?: string | null
          role: string
          video_id: string
        }
        Update: {
          bucket?: string
          created_at?: string
          id?: string
          owner_id?: string
          path?: string
          project_id?: string
          released_at?: string | null
          role?: string
          video_id?: string
        }
        Relationships: []
      }
      pvg_people: {
        Row: {
          appearance_description: string | null
          created_at: string
          extra_photos: NonNullable<Json>
          face_quality: string
          id: string
          name: string | null
          optimized_bucket: string | null
          optimized_path: string | null
          original_bucket: string | null
          original_path: string | null
          part_text: string | null
          personal_voice_id: string | null
          position: number
          project_id: string
          recording_bucket: string | null
          recording_duration_seconds: number | null
          recording_mime: string | null
          recording_path: string | null
          role: string
          source: string
          speaking_style: string | null
          updated_at: string
          user_id: string
          voice_category: string | null
          voice_confirmed: boolean
          voice_id: string | null
          voice_name: string | null
          voice_provider: string | null
          voice_source: string | null
        }
        ComputedFields: never
        Insert: {
          appearance_description?: string | null
          created_at?: string
          extra_photos?: NonNullable<Json>
          face_quality?: string
          id?: string
          name?: string | null
          optimized_bucket?: string | null
          optimized_path?: string | null
          original_bucket?: string | null
          original_path?: string | null
          part_text?: string | null
          personal_voice_id?: string | null
          position?: number
          project_id: string
          recording_bucket?: string | null
          recording_duration_seconds?: number | null
          recording_mime?: string | null
          recording_path?: string | null
          role?: string
          source?: string
          speaking_style?: string | null
          updated_at?: string
          user_id: string
          voice_category?: string | null
          voice_confirmed?: boolean
          voice_id?: string | null
          voice_name?: string | null
          voice_provider?: string | null
          voice_source?: string | null
        }
        Update: {
          appearance_description?: string | null
          created_at?: string
          extra_photos?: NonNullable<Json>
          face_quality?: string
          id?: string
          name?: string | null
          optimized_bucket?: string | null
          optimized_path?: string | null
          original_bucket?: string | null
          original_path?: string | null
          part_text?: string | null
          personal_voice_id?: string | null
          position?: number
          project_id?: string
          recording_bucket?: string | null
          recording_duration_seconds?: number | null
          recording_mime?: string | null
          recording_path?: string | null
          role?: string
          source?: string
          speaking_style?: string | null
          updated_at?: string
          user_id?: string
          voice_category?: string | null
          voice_confirmed?: boolean
          voice_id?: string | null
          voice_name?: string | null
          voice_provider?: string | null
          voice_source?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pvg_people_personal_voice_id_fkey"
            columns: ["personal_voice_id"]
            isOneToOne: false
            referencedRelation: "pvg_personal_voices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pvg_people_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "pvg_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      pvg_personal_voices: {
        Row: {
          consent_confirmed: boolean
          consent_confirmed_at: string | null
          created_at: string
          display_name: string
          duration_seconds: number
          id: string
          language: string
          preview_bucket: string | null
          preview_mime: string | null
          preview_path: string | null
          processed_bucket: string | null
          processed_mime: string | null
          processed_path: string | null
          processing_error: string | null
          processing_status: string
          project_id: string | null
          provider: string | null
          provider_voice_id: string | null
          sample_count: number
          samples: NonNullable<Json>
          scope: string
          source_bucket: string | null
          source_mime: string | null
          source_path: string | null
          test_text: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          consent_confirmed?: boolean
          consent_confirmed_at?: string | null
          created_at?: string
          display_name: string
          duration_seconds?: number
          id?: string
          language?: string
          preview_bucket?: string | null
          preview_mime?: string | null
          preview_path?: string | null
          processed_bucket?: string | null
          processed_mime?: string | null
          processed_path?: string | null
          processing_error?: string | null
          processing_status?: string
          project_id?: string | null
          provider?: string | null
          provider_voice_id?: string | null
          sample_count?: number
          samples?: NonNullable<Json>
          scope?: string
          source_bucket?: string | null
          source_mime?: string | null
          source_path?: string | null
          test_text?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          consent_confirmed?: boolean
          consent_confirmed_at?: string | null
          created_at?: string
          display_name?: string
          duration_seconds?: number
          id?: string
          language?: string
          preview_bucket?: string | null
          preview_mime?: string | null
          preview_path?: string | null
          processed_bucket?: string | null
          processed_mime?: string | null
          processed_path?: string | null
          processing_error?: string | null
          processing_status?: string
          project_id?: string | null
          provider?: string | null
          provider_voice_id?: string | null
          sample_count?: number
          samples?: NonNullable<Json>
          scope?: string
          source_bucket?: string | null
          source_mime?: string | null
          source_path?: string | null
          test_text?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pvg_personal_voices_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "pvg_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      pvg_project_versions: {
        Row: {
          created_at: string
          id: string
          project_id: string
          snapshot: NonNullable<Json>
          user_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          project_id: string
          snapshot?: NonNullable<Json>
          user_id: string
          version: number
        }
        Update: {
          created_at?: string
          id?: string
          project_id?: string
          snapshot?: NonNullable<Json>
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "pvg_project_versions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "pvg_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      pvg_projects: {
        Row: {
          access_expires_at: string | null
          access_restored_at: string | null
          access_restored_by: string | null
          action_description: string | null
          chorus_voice_ids: NonNullable<Json>
          created_at: string
          credit_history: NonNullable<Json>
          credits_charged: number
          deleted_at: string | null
          delivered_at: string | null
          delivered_video_id: string | null
          edit_heartbeat_at: string | null
          edit_session_id: string | null
          first_download_at: string | null
          generations_limit: number
          generations_used: number
          greeting_keywords: string
          greeting_mode: string
          greeting_text: string
          id: string
          last_saved_at: string
          music_settings: NonNullable<Json>
          occasion: string | null
          order_cost: number
          permanently_deleted: boolean
          purge_after: string | null
          recipient_name: string | null
          restored_at: string | null
          restored_by: string | null
          retention_days_applied: number | null
          retention_deadline: string | null
          scene_description: string | null
          scene_packs: number
          scene_paid_attempts: number
          scene_paid_credits: number
          scene_sounds: boolean
          selected_scene_id: string | null
          single_speaker_person_id: string | null
          speech_mode: string
          status: string
          status_before_delete: string | null
          storage_routing: string | null
          sync_mode: string
          updated_at: string
          user_id: string
          version: number
          video_duration_seconds: number
          voice_settings: NonNullable<Json>
          volume_settings: NonNullable<Json>
          workflow_step: string
        }
        ComputedFields: never
        Insert: {
          access_expires_at?: string | null
          access_restored_at?: string | null
          access_restored_by?: string | null
          action_description?: string | null
          chorus_voice_ids?: NonNullable<Json>
          created_at?: string
          credit_history?: NonNullable<Json>
          credits_charged?: number
          deleted_at?: string | null
          delivered_at?: string | null
          delivered_video_id?: string | null
          edit_heartbeat_at?: string | null
          edit_session_id?: string | null
          first_download_at?: string | null
          generations_limit?: number
          generations_used?: number
          greeting_keywords?: string
          greeting_mode?: string
          greeting_text?: string
          id?: string
          last_saved_at?: string
          music_settings?: NonNullable<Json>
          occasion?: string | null
          order_cost?: number
          permanently_deleted?: boolean
          purge_after?: string | null
          recipient_name?: string | null
          restored_at?: string | null
          restored_by?: string | null
          retention_days_applied?: number | null
          retention_deadline?: string | null
          scene_description?: string | null
          scene_packs?: number
          scene_paid_attempts?: number
          scene_paid_credits?: number
          scene_sounds?: boolean
          selected_scene_id?: string | null
          single_speaker_person_id?: string | null
          speech_mode?: string
          status?: string
          status_before_delete?: string | null
          storage_routing?: string | null
          sync_mode?: string
          updated_at?: string
          user_id: string
          version?: number
          video_duration_seconds?: number
          voice_settings?: NonNullable<Json>
          volume_settings?: NonNullable<Json>
          workflow_step?: string
        }
        Update: {
          access_expires_at?: string | null
          access_restored_at?: string | null
          access_restored_by?: string | null
          action_description?: string | null
          chorus_voice_ids?: NonNullable<Json>
          created_at?: string
          credit_history?: NonNullable<Json>
          credits_charged?: number
          deleted_at?: string | null
          delivered_at?: string | null
          delivered_video_id?: string | null
          edit_heartbeat_at?: string | null
          edit_session_id?: string | null
          first_download_at?: string | null
          generations_limit?: number
          generations_used?: number
          greeting_keywords?: string
          greeting_mode?: string
          greeting_text?: string
          id?: string
          last_saved_at?: string
          music_settings?: NonNullable<Json>
          occasion?: string | null
          order_cost?: number
          permanently_deleted?: boolean
          purge_after?: string | null
          recipient_name?: string | null
          restored_at?: string | null
          restored_by?: string | null
          retention_days_applied?: number | null
          retention_deadline?: string | null
          scene_description?: string | null
          scene_packs?: number
          scene_paid_attempts?: number
          scene_paid_credits?: number
          scene_sounds?: boolean
          selected_scene_id?: string | null
          single_speaker_person_id?: string | null
          speech_mode?: string
          status?: string
          status_before_delete?: string | null
          storage_routing?: string | null
          sync_mode?: string
          updated_at?: string
          user_id?: string
          version?: number
          video_duration_seconds?: number
          voice_settings?: NonNullable<Json>
          volume_settings?: NonNullable<Json>
          workflow_step?: string
        }
        Relationships: [
          {
            foreignKeyName: "pvg_projects_single_speaker_person_id_fkey"
            columns: ["single_speaker_person_id"]
            isOneToOne: false
            referencedRelation: "pvg_people"
            referencedColumns: ["id"]
          },
        ]
      }
      pvg_provider_callbacks: {
        Row: {
          delivery_id: string
          event: string | null
          outcome: string
          prediction_id: string | null
          provider: string
          received_at: string
          video_id: string | null
        }
        ComputedFields: never
        Insert: {
          delivery_id: string
          event?: string | null
          outcome: string
          prediction_id?: string | null
          provider: string
          received_at?: string
          video_id?: string | null
        }
        Update: {
          delivery_id?: string
          event?: string | null
          outcome?: string
          prediction_id?: string | null
          provider?: string
          received_at?: string
          video_id?: string | null
        }
        Relationships: []
      }
      pvg_scenes: {
        Row: {
          completed_at: string | null
          created_at: string
          error_code: string | null
          error_message: string | null
          generator_adapter: Json | null
          generator_key: string | null
          generator_model: string | null
          id: string
          prediction_id: string | null
          project_id: string
          prompt: string | null
          prompt_en: string | null
          status: string
          storage_bucket: string | null
          storage_path: string | null
          submitted_at: string | null
          updated_at: string
          user_id: string
          variation_index: number
          wait_deadline: string | null
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          error_code?: string | null
          error_message?: string | null
          generator_adapter?: Json | null
          generator_key?: string | null
          generator_model?: string | null
          id?: string
          prediction_id?: string | null
          project_id: string
          prompt?: string | null
          prompt_en?: string | null
          status?: string
          storage_bucket?: string | null
          storage_path?: string | null
          submitted_at?: string | null
          updated_at?: string
          user_id: string
          variation_index?: number
          wait_deadline?: string | null
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          error_code?: string | null
          error_message?: string | null
          generator_adapter?: Json | null
          generator_key?: string | null
          generator_model?: string | null
          id?: string
          prediction_id?: string | null
          project_id?: string
          prompt?: string | null
          prompt_en?: string | null
          status?: string
          storage_bucket?: string | null
          storage_path?: string | null
          submitted_at?: string | null
          updated_at?: string
          user_id?: string
          variation_index?: number
          wait_deadline?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pvg_scenes_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "pvg_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      pvg_videos: {
        Row: {
          action_description: string | null
          audio_seconds: number | null
          callback_count: number
          charge_txn_id: string | null
          completed_at: string | null
          created_at: string
          credits_charged: number
          delivered_at: string | null
          dispatch_fingerprint: string | null
          dispatched_at: string | null
          duration_seconds: number
          error_code: string | null
          error_message: string | null
          generator_key: string | null
          generator_model: string | null
          id: string
          is_selected: boolean
          job_id: string
          last_callback_at: string | null
          last_reconcile_at: string | null
          last_reconcile_error: string | null
          lipsync_active_speaker: boolean | null
          lipsync_cost_usd: number | null
          lipsync_generator_key: string | null
          lipsync_generator_model: string | null
          lipsync_predict_seconds: number | null
          lipsync_prediction_id: string | null
          mix_signature: string | null
          mix_storage_path: string | null
          needs_review: boolean
          next_reconcile_at: string | null
          payment_key: string | null
          prediction_id: string | null
          project_id: string
          reconcile_attempts: number
          reconcile_token: string | null
          reconcile_until: string | null
          refund_txn_id: string | null
          request_snapshot: Json | null
          review_flagged_at: string | null
          review_reason: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          scene_sounds: boolean
          seed: number | null
          silent_bucket: string | null
          silent_path: string | null
          speaker_person_id: string | null
          speech_route: string | null
          stage: string
          status: string
          storage_bucket: string | null
          storage_path: string | null
          submission_state: string | null
          updated_at: string
          user_id: string
          variant_index: number
          video_audio_enabled: boolean
          video_cost_usd: number | null
          video_generator_adapter: Json | null
          video_generator_key: string | null
          video_generator_model: string | null
          video_predict_seconds: number | null
          video_prediction_id: string | null
          video_resolution: string | null
        }
        ComputedFields: never
        Insert: {
          action_description?: string | null
          audio_seconds?: number | null
          callback_count?: number
          charge_txn_id?: string | null
          completed_at?: string | null
          created_at?: string
          credits_charged?: number
          delivered_at?: string | null
          dispatch_fingerprint?: string | null
          dispatched_at?: string | null
          duration_seconds?: number
          error_code?: string | null
          error_message?: string | null
          generator_key?: string | null
          generator_model?: string | null
          id?: string
          is_selected?: boolean
          job_id: string
          last_callback_at?: string | null
          last_reconcile_at?: string | null
          last_reconcile_error?: string | null
          lipsync_active_speaker?: boolean | null
          lipsync_cost_usd?: number | null
          lipsync_generator_key?: string | null
          lipsync_generator_model?: string | null
          lipsync_predict_seconds?: number | null
          lipsync_prediction_id?: string | null
          mix_signature?: string | null
          mix_storage_path?: string | null
          needs_review?: boolean
          next_reconcile_at?: string | null
          payment_key?: string | null
          prediction_id?: string | null
          project_id: string
          reconcile_attempts?: number
          reconcile_token?: string | null
          reconcile_until?: string | null
          refund_txn_id?: string | null
          request_snapshot?: Json | null
          review_flagged_at?: string | null
          review_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          scene_sounds?: boolean
          seed?: number | null
          silent_bucket?: string | null
          silent_path?: string | null
          speaker_person_id?: string | null
          speech_route?: never
          stage?: string
          status?: string
          storage_bucket?: string | null
          storage_path?: string | null
          submission_state?: string | null
          updated_at?: string
          user_id: string
          variant_index?: number
          video_audio_enabled?: boolean
          video_cost_usd?: number | null
          video_generator_adapter?: Json | null
          video_generator_key?: string | null
          video_generator_model?: string | null
          video_predict_seconds?: number | null
          video_prediction_id?: string | null
          video_resolution?: string | null
        }
        Update: {
          action_description?: string | null
          audio_seconds?: number | null
          callback_count?: number
          charge_txn_id?: string | null
          completed_at?: string | null
          created_at?: string
          credits_charged?: number
          delivered_at?: string | null
          dispatch_fingerprint?: string | null
          dispatched_at?: string | null
          duration_seconds?: number
          error_code?: string | null
          error_message?: string | null
          generator_key?: string | null
          generator_model?: string | null
          id?: string
          is_selected?: boolean
          job_id?: string
          last_callback_at?: string | null
          last_reconcile_at?: string | null
          last_reconcile_error?: string | null
          lipsync_active_speaker?: boolean | null
          lipsync_cost_usd?: number | null
          lipsync_generator_key?: string | null
          lipsync_generator_model?: string | null
          lipsync_predict_seconds?: number | null
          lipsync_prediction_id?: string | null
          mix_signature?: string | null
          mix_storage_path?: string | null
          needs_review?: boolean
          next_reconcile_at?: string | null
          payment_key?: string | null
          prediction_id?: string | null
          project_id?: string
          reconcile_attempts?: number
          reconcile_token?: string | null
          reconcile_until?: string | null
          refund_txn_id?: string | null
          request_snapshot?: Json | null
          review_flagged_at?: string | null
          review_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          scene_sounds?: boolean
          seed?: number | null
          silent_bucket?: string | null
          silent_path?: string | null
          speaker_person_id?: string | null
          speech_route?: never
          stage?: string
          status?: string
          storage_bucket?: string | null
          storage_path?: string | null
          submission_state?: string | null
          updated_at?: string
          user_id?: string
          variant_index?: number
          video_audio_enabled?: boolean
          video_cost_usd?: number | null
          video_generator_adapter?: Json | null
          video_generator_key?: string | null
          video_generator_model?: string | null
          video_predict_seconds?: number | null
          video_prediction_id?: string | null
          video_resolution?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pvg_videos_charge_txn_id_fkey"
            columns: ["charge_txn_id"]
            isOneToOne: false
            referencedRelation: "credit_transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pvg_videos_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "pvg_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pvg_videos_refund_txn_id_fkey"
            columns: ["refund_txn_id"]
            isOneToOne: false
            referencedRelation: "credit_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      pvg_voice_logs: {
        Row: {
          character_count: number
          created_at: string
          error_message: string | null
          generation_ms: number
          id: string
          language: string
          project_id: string | null
          provider: string
          success: boolean
          user_id: string | null
          voice_id: string
        }
        ComputedFields: never
        Insert: {
          character_count?: number
          created_at?: string
          error_message?: string | null
          generation_ms?: number
          id?: string
          language?: string
          project_id?: string | null
          provider?: string
          success?: boolean
          user_id?: string | null
          voice_id?: string
        }
        Update: {
          character_count?: number
          created_at?: string
          error_message?: string | null
          generation_ms?: number
          id?: string
          language?: string
          project_id?: string | null
          provider?: string
          success?: boolean
          user_id?: string | null
          voice_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pvg_voice_logs_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "pvg_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      pvg_voice_recordings: {
        Row: {
          active_version: string
          created_at: string
          duration_seconds: number
          enhanced_bucket: string | null
          enhanced_mime: string | null
          enhanced_path: string | null
          id: string
          language: string
          original_bucket: string | null
          original_mime: string | null
          original_path: string | null
          permission_confirmed: boolean
          permission_confirmed_at: string | null
          person_id: string
          processed_bucket: string | null
          processed_mime: string | null
          processed_path: string | null
          processing_error: string | null
          processing_status: string
          project_id: string
          updated_at: string
          user_id: string
          voice_model_id: string | null
          voice_model_provider: string | null
          voice_model_status: string
        }
        ComputedFields: never
        Insert: {
          active_version?: string
          created_at?: string
          duration_seconds?: number
          enhanced_bucket?: string | null
          enhanced_mime?: string | null
          enhanced_path?: string | null
          id?: string
          language?: string
          original_bucket?: string | null
          original_mime?: string | null
          original_path?: string | null
          permission_confirmed?: boolean
          permission_confirmed_at?: string | null
          person_id: string
          processed_bucket?: string | null
          processed_mime?: string | null
          processed_path?: string | null
          processing_error?: string | null
          processing_status?: string
          project_id: string
          updated_at?: string
          user_id: string
          voice_model_id?: string | null
          voice_model_provider?: string | null
          voice_model_status?: string
        }
        Update: {
          active_version?: string
          created_at?: string
          duration_seconds?: number
          enhanced_bucket?: string | null
          enhanced_mime?: string | null
          enhanced_path?: string | null
          id?: string
          language?: string
          original_bucket?: string | null
          original_mime?: string | null
          original_path?: string | null
          permission_confirmed?: boolean
          permission_confirmed_at?: string | null
          person_id?: string
          processed_bucket?: string | null
          processed_mime?: string | null
          processed_path?: string | null
          processing_error?: string | null
          processing_status?: string
          project_id?: string
          updated_at?: string
          user_id?: string
          voice_model_id?: string | null
          voice_model_provider?: string | null
          voice_model_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "pvg_voice_recordings_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: true
            referencedRelation: "pvg_people"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pvg_voice_recordings_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "pvg_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      pvg_voiceovers: {
        Row: {
          character_count: number
          created_at: string
          credits_used: number
          duration_seconds: number
          generated_at: string
          greeting_text: string
          id: string
          language: string
          mime_type: string
          model_id: string
          model_label: string
          project_id: string
          provider: string
          speech_mode: string
          storage_bucket: string
          storage_path: string
          sync_mode: string | null
          track_summary: NonNullable<Json>
          updated_at: string
          user_id: string
          voice_id: string
          voice_name: string
        }
        ComputedFields: never
        Insert: {
          character_count?: number
          created_at?: string
          credits_used?: number
          duration_seconds?: number
          generated_at?: string
          greeting_text?: string
          id?: string
          language?: string
          mime_type?: string
          model_id?: string
          model_label?: string
          project_id: string
          provider?: string
          speech_mode?: string
          storage_bucket?: string
          storage_path: string
          sync_mode?: string | null
          track_summary?: NonNullable<Json>
          updated_at?: string
          user_id: string
          voice_id: string
          voice_name?: string
        }
        Update: {
          character_count?: number
          created_at?: string
          credits_used?: number
          duration_seconds?: number
          generated_at?: string
          greeting_text?: string
          id?: string
          language?: string
          mime_type?: string
          model_id?: string
          model_label?: string
          project_id?: string
          provider?: string
          speech_mode?: string
          storage_bucket?: string
          storage_path?: string
          sync_mode?: string | null
          track_summary?: NonNullable<Json>
          updated_at?: string
          user_id?: string
          voice_id?: string
          voice_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "pvg_voiceovers_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "pvg_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      ready_design_visibility: {
        Row: {
          created_at: string
          hidden: boolean
          id: string
          object_key: string
          stage: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          hidden?: boolean
          id?: string
          object_key: string
          stage: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          hidden?: boolean
          id?: string
          object_key?: string
          stage?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      scheduled_deliveries: {
        Row: {
          attempted_count: number
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at: string
          destination: string
          id: string
          last_attempt_at: string | null
          metadata: NonNullable<Json>
          order_id: string | null
          scheduled_for: string
          status: Database["public"]["Enums"]["notification_status"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempted_count?: number
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          destination: string
          id?: string
          last_attempt_at?: string | null
          metadata?: NonNullable<Json>
          order_id?: string | null
          scheduled_for: string
          status?: Database["public"]["Enums"]["notification_status"]
          updated_at?: string
          user_id: string
        }
        Update: {
          attempted_count?: number
          channel?: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          destination?: string
          id?: string
          last_attempt_at?: string | null
          metadata?: NonNullable<Json>
          order_id?: string | null
          scheduled_for?: string
          status?: Database["public"]["Enums"]["notification_status"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "scheduled_deliveries_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      showcase_cleanup_config: {
        Row: {
          cleanup_enabled: boolean
          id: boolean
          retention_days: number | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          cleanup_enabled?: boolean
          id?: boolean
          retention_days?: number | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          cleanup_enabled?: boolean
          id?: boolean
          retention_days?: number | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      showcase_retired_files: {
        Row: {
          content_type: string | null
          id: string
          permanently_deleted_at: string | null
          purge_after: string | null
          reason: string
          retired_at: string
          role: string
          storage_path: string
          work_id: string
        }
        ComputedFields: never
        Insert: {
          content_type?: string | null
          id?: string
          permanently_deleted_at?: string | null
          purge_after?: string | null
          reason: string
          retired_at?: string
          role: string
          storage_path: string
          work_id: string
        }
        Update: {
          content_type?: string | null
          id?: string
          permanently_deleted_at?: string | null
          purge_after?: string | null
          reason?: string
          retired_at?: string
          role?: string
          storage_path?: string
          work_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "showcase_retired_files_work_id_fkey"
            columns: ["work_id"]
            isOneToOne: false
            referencedRelation: "showcase_works"
            referencedColumns: ["id"]
          },
        ]
      }
      showcase_works: {
        Row: {
          category: string
          content_type: string | null
          cover_content_type: string | null
          cover_file_name: string | null
          cover_file_size: number | null
          cover_storage_path: string | null
          created_at: string
          deleted_at: string | null
          file_name: string | null
          file_size: number | null
          id: string
          permission_note: string | null
          permission_recorded_at: string | null
          permission_recorded_by: string | null
          published: boolean
          sort_order: number
          source_kind: string
          storage_path: string | null
          title_translations: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category: string
          content_type?: string | null
          cover_content_type?: string | null
          cover_file_name?: string | null
          cover_file_size?: number | null
          cover_storage_path?: string | null
          created_at?: string
          deleted_at?: string | null
          file_name?: string | null
          file_size?: number | null
          id?: string
          permission_note?: string | null
          permission_recorded_at?: string | null
          permission_recorded_by?: string | null
          published?: boolean
          sort_order?: number
          source_kind?: string
          storage_path?: string | null
          title_translations?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          category?: string
          content_type?: string | null
          cover_content_type?: string | null
          cover_file_name?: string | null
          cover_file_size?: number | null
          cover_storage_path?: string | null
          created_at?: string
          deleted_at?: string | null
          file_name?: string | null
          file_size?: number | null
          id?: string
          permission_note?: string | null
          permission_recorded_at?: string | null
          permission_recorded_by?: string | null
          published?: boolean
          sort_order?: number
          source_kind?: string
          storage_path?: string | null
          title_translations?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: []
      }
      site_design_asset_removals: {
        Row: {
          asset_id: string
          asset_snapshot: NonNullable<Json>
          attempts: number
          b2_state: string
          completed_at: string | null
          created_at: string
          id: string
          last_actor: string
          last_error: string | null
          lease_token: string | null
          lease_until: string | null
          object_key: string
          r2_state: string
          requested_by: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          asset_id: string
          asset_snapshot?: NonNullable<Json>
          attempts?: number
          b2_state?: string
          completed_at?: string | null
          created_at?: string
          id?: string
          last_actor: string
          last_error?: string | null
          lease_token?: string | null
          lease_until?: string | null
          object_key: string
          r2_state?: string
          requested_by: string
          status?: string
          updated_at?: string
        }
        Update: {
          asset_id?: string
          asset_snapshot?: NonNullable<Json>
          attempts?: number
          b2_state?: string
          completed_at?: string | null
          created_at?: string
          id?: string
          last_actor?: string
          last_error?: string | null
          lease_token?: string | null
          lease_until?: string | null
          object_key?: string
          r2_state?: string
          requested_by?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "site_design_asset_removals_asset_id_fkey"
            columns: ["asset_id"]
            isOneToOne: true
            referencedRelation: "site_design_assets"
            referencedColumns: ["id"]
          },
        ]
      }
      site_design_assets: {
        Row: {
          bucket: string
          byte_size: number | null
          created_at: string
          created_by: string | null
          generation: Json | null
          has_alpha: boolean | null
          height: number | null
          id: string
          kind: string
          mime_type: string
          name: string
          origin: string
          path: string
          provider_cost_usd: number | null
          removal_state: string | null
          removed_at: string | null
          status: string
          updated_at: string
          width: number | null
        }
        ComputedFields: never
        Insert: {
          bucket?: string
          byte_size?: number | null
          created_at?: string
          created_by?: string | null
          generation?: Json | null
          has_alpha?: boolean | null
          height?: number | null
          id?: string
          kind: string
          mime_type: string
          name?: string
          origin?: string
          path: string
          provider_cost_usd?: number | null
          removal_state?: string | null
          removed_at?: string | null
          status?: string
          updated_at?: string
          width?: number | null
        }
        Update: {
          bucket?: string
          byte_size?: number | null
          created_at?: string
          created_by?: string | null
          generation?: Json | null
          has_alpha?: boolean | null
          height?: number | null
          id?: string
          kind?: string
          mime_type?: string
          name?: string
          origin?: string
          path?: string
          provider_cost_usd?: number | null
          removal_state?: string | null
          removed_at?: string | null
          status?: string
          updated_at?: string
          width?: number | null
        }
        Relationships: []
      }
      site_design_settings: {
        Row: {
          animations: boolean
          enabled: boolean
          id: boolean
          manual_theme_id: string | null
          show_cabinet: boolean
          show_home: boolean
          show_info: boolean
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          animations?: boolean
          enabled?: boolean
          id?: boolean
          manual_theme_id?: string | null
          show_cabinet?: boolean
          show_home?: boolean
          show_info?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          animations?: boolean
          enabled?: boolean
          id?: boolean
          manual_theme_id?: string | null
          show_cabinet?: boolean
          show_home?: boolean
          show_info?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "site_design_settings_manual_theme_id_fkey"
            columns: ["manual_theme_id"]
            isOneToOne: false
            referencedRelation: "site_design_themes"
            referencedColumns: ["id"]
          },
        ]
      }
      site_design_themes: {
        Row: {
          category: string
          created_at: string
          created_by: string | null
          deleted_at: string | null
          draft: NonNullable<Json>
          ends_at: string | null
          id: string
          name: string
          priority: number
          published: Json | null
          published_at: string | null
          published_by: string | null
          recurrence: string
          schedule_enabled: boolean
          schedule_timezone: string | null
          starts_at: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          category?: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          draft?: NonNullable<Json>
          ends_at?: string | null
          id?: string
          name: string
          priority?: number
          published?: Json | null
          published_at?: string | null
          published_by?: string | null
          recurrence?: string
          schedule_enabled?: boolean
          schedule_timezone?: string | null
          starts_at?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          category?: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          draft?: NonNullable<Json>
          ends_at?: string | null
          id?: string
          name?: string
          priority?: number
          published?: Json | null
          published_at?: string | null
          published_by?: string | null
          recurrence?: string
          schedule_enabled?: boolean
          schedule_timezone?: string | null
          starts_at?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      storage_admin_operations: {
        Row: {
          actor_user_id: string | null
          bytes: number
          conflicts: number
          cursor: string | null
          destination_provider: string | null
          done: number
          error: string | null
          failed: number
          finished_at: string | null
          id: string
          key_prefix: string | null
          kind: string
          lease_token: string | null
          lease_until: string | null
          result: Json | null
          scope: string
          source_provider: string | null
          started_at: string
          status: string
          total: number
          updated_at: string
          verified: number
        }
        ComputedFields: never
        Insert: {
          actor_user_id?: string | null
          bytes?: number
          conflicts?: number
          cursor?: string | null
          destination_provider?: string | null
          done?: number
          error?: string | null
          failed?: number
          finished_at?: string | null
          id?: string
          key_prefix?: string | null
          kind: string
          lease_token?: string | null
          lease_until?: string | null
          result?: Json | null
          scope?: string
          source_provider?: string | null
          started_at?: string
          status?: string
          total?: number
          updated_at?: string
          verified?: number
        }
        Update: {
          actor_user_id?: string | null
          bytes?: number
          conflicts?: number
          cursor?: string | null
          destination_provider?: string | null
          done?: number
          error?: string | null
          failed?: number
          finished_at?: string | null
          id?: string
          key_prefix?: string | null
          kind?: string
          lease_token?: string | null
          lease_until?: string | null
          result?: Json | null
          scope?: string
          source_provider?: string | null
          started_at?: string
          status?: string
          total?: number
          updated_at?: string
          verified?: number
        }
        Relationships: []
      }
      storage_inventory_snapshots: {
        Row: {
          by_area: NonNullable<Json>
          bytes: number
          complete: boolean
          id: string
          objects: number
          operation_id: string | null
          provider: string
          taken_at: string
        }
        ComputedFields: never
        Insert: {
          by_area?: NonNullable<Json>
          bytes?: number
          complete?: boolean
          id?: string
          objects?: number
          operation_id?: string | null
          provider: string
          taken_at?: string
        }
        Update: {
          by_area?: NonNullable<Json>
          bytes?: number
          complete?: boolean
          id?: string
          objects?: number
          operation_id?: string | null
          provider?: string
          taken_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "storage_inventory_snapshots_operation_id_fkey"
            columns: ["operation_id"]
            isOneToOne: false
            referencedRelation: "storage_admin_operations"
            referencedColumns: ["id"]
          },
        ]
      }
      storage_placements: {
        Row: {
          attempts: number
          backup_auto_retry: boolean
          backup_diagnostics: Json | null
          backup_history: NonNullable<Json>
          backup_lease_token: string | null
          backup_lease_until: string | null
          backup_retry_count: number
          backup_stage: string | null
          checksum: string | null
          content_type: string | null
          created_at: string
          id: string
          last_backup_at: string | null
          last_error: string | null
          object_key: string
          product: string | null
          project_id: string | null
          provider: string
          retry_after: string | null
          role: string
          size_bytes: number | null
          status: string
          transfer_state: Json | null
          updated_at: string
          user_id: string | null
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          backup_auto_retry?: boolean
          backup_diagnostics?: Json | null
          backup_history?: NonNullable<Json>
          backup_lease_token?: string | null
          backup_lease_until?: string | null
          backup_retry_count?: number
          backup_stage?: string | null
          checksum?: string | null
          content_type?: string | null
          created_at?: string
          id?: string
          last_backup_at?: string | null
          last_error?: string | null
          object_key: string
          product?: string | null
          project_id?: string | null
          provider: string
          retry_after?: string | null
          role: string
          size_bytes?: number | null
          status?: string
          transfer_state?: Json | null
          updated_at?: string
          user_id?: string | null
          verified_at?: string | null
        }
        Update: {
          attempts?: number
          backup_auto_retry?: boolean
          backup_diagnostics?: Json | null
          backup_history?: NonNullable<Json>
          backup_lease_token?: string | null
          backup_lease_until?: string | null
          backup_retry_count?: number
          backup_stage?: string | null
          checksum?: string | null
          content_type?: string | null
          created_at?: string
          id?: string
          last_backup_at?: string | null
          last_error?: string | null
          object_key?: string
          product?: string | null
          project_id?: string | null
          provider?: string
          retry_after?: string | null
          role?: string
          size_bytes?: number | null
          status?: string
          transfer_state?: Json | null
          updated_at?: string
          user_id?: string | null
          verified_at?: string | null
        }
        Relationships: []
      }
      storage_platform_state: {
        Row: {
          changed_at: string
          changed_by: string | null
          lock_token: string | null
          lock_until: string | null
          mode: string
          operation_id: string | null
          read_provider: string
          reason: string | null
          scope: string
          version: number
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by?: string | null
          lock_token?: string | null
          lock_until?: string | null
          mode?: string
          operation_id?: string | null
          read_provider?: string
          reason?: string | null
          scope: string
          version?: number
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          lock_token?: string | null
          lock_until?: string | null
          mode?: string
          operation_id?: string | null
          read_provider?: string
          reason?: string | null
          scope?: string
          version?: number
        }
        Relationships: []
      }
      storage_product_routing: {
        Row: {
          mode: string
          product: string
          reason: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          mode?: string
          product: string
          reason?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          mode?: string
          product?: string
          reason?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      storage_provider_health: {
        Row: {
          actor_user_id: string | null
          checked_at: string
          delete_ok: boolean | null
          error: string | null
          id: string
          latency_ms: number | null
          ok: boolean
          provider: string
          read_ok: boolean | null
          scope: string
          write_ok: boolean | null
        }
        ComputedFields: never
        Insert: {
          actor_user_id?: string | null
          checked_at?: string
          delete_ok?: boolean | null
          error?: string | null
          id?: string
          latency_ms?: number | null
          ok: boolean
          provider: string
          read_ok?: boolean | null
          scope?: string
          write_ok?: boolean | null
        }
        Update: {
          actor_user_id?: string | null
          checked_at?: string
          delete_ok?: boolean | null
          error?: string | null
          id?: string
          latency_ms?: number | null
          ok?: boolean
          provider?: string
          read_ok?: boolean | null
          scope?: string
          write_ok?: boolean | null
        }
        Relationships: []
      }
      storage_recovery_items: {
        Row: {
          attempts: number
          destination_checksum: string | null
          error: string | null
          expected_checksum: string | null
          expected_size: number | null
          object_key: string
          operation_id: string
          state: string
          transfer_state: Json | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          destination_checksum?: string | null
          error?: string | null
          expected_checksum?: string | null
          expected_size?: number | null
          object_key: string
          operation_id: string
          state?: string
          transfer_state?: Json | null
          updated_at?: string
        }
        Update: {
          attempts?: number
          destination_checksum?: string | null
          error?: string | null
          expected_checksum?: string | null
          expected_size?: number | null
          object_key?: string
          operation_id?: string
          state?: string
          transfer_state?: Json | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "storage_recovery_items_operation_id_fkey"
            columns: ["operation_id"]
            isOneToOne: false
            referencedRelation: "storage_admin_operations"
            referencedColumns: ["id"]
          },
        ]
      }
      storage_routing_overrides: {
        Row: {
          created_at: string
          expires_at: string
          mode: string
          product: string
          reason: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          mode: string
          product: string
          reason: string
          user_id: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          mode?: string
          product?: string
          reason?: string
          user_id?: string
        }
        Relationships: []
      }
      studio_promo_windows: {
        Row: {
          created_at: string
          id: string
          is_enabled: boolean
          poster_path: string | null
          slot: string
          sort_order: number
          storage_bucket: string | null
          storage_path: string | null
          title: string
          updated_at: string
          video_url: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_enabled?: boolean
          poster_path?: string | null
          slot: string
          sort_order?: number
          storage_bucket?: string | null
          storage_path?: string | null
          title: string
          updated_at?: string
          video_url?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          is_enabled?: boolean
          poster_path?: string | null
          slot?: string
          sort_order?: number
          storage_bucket?: string | null
          storage_path?: string | null
          title?: string
          updated_at?: string
          video_url?: string | null
        }
        Relationships: []
      }
      subscription_credit_grants: {
        Row: {
          expires_at: string | null
          granted_amount: number
          granted_at: string
          id: string
          metadata: NonNullable<Json>
          subscription_id: string
          wallet_id: string
        }
        ComputedFields: never
        Insert: {
          expires_at?: string | null
          granted_amount: number
          granted_at?: string
          id?: string
          metadata?: NonNullable<Json>
          subscription_id: string
          wallet_id: string
        }
        Update: {
          expires_at?: string | null
          granted_amount?: number
          granted_at?: string
          id?: string
          metadata?: NonNullable<Json>
          subscription_id?: string
          wallet_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscription_credit_grants_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscription_credit_grants_wallet_id_fkey"
            columns: ["wallet_id"]
            isOneToOne: false
            referencedRelation: "credit_wallets"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          cancel_at_period_end: boolean
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          id: string
          metadata: NonNullable<Json>
          plan_code: string
          provider: string | null
          provider_reference: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          metadata?: NonNullable<Json>
          plan_code: string
          provider?: string | null
          provider_reference?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          metadata?: NonNullable<Json>
          plan_code?: string
          provider?: string | null
          provider_reference?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      support_ai_runs: {
        Row: {
          actor_id: string | null
          article_id: string | null
          chars_in: number
          chars_out: number
          cost: number | null
          cost_currency: string | null
          cost_source: string | null
          created_at: string
          error_code: string | null
          finished_at: string | null
          id: string
          kind: string
          language: string | null
          message_id: string | null
          paid: boolean
          paid_at: string | null
          reason: string | null
          request_id: string
          status: string
          tokens_in: number | null
          tokens_out: number | null
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          article_id?: string | null
          chars_in?: number
          chars_out?: number
          cost?: number | null
          cost_currency?: string | null
          cost_source?: string | null
          created_at?: string
          error_code?: string | null
          finished_at?: string | null
          id?: string
          kind: string
          language?: string | null
          message_id?: string | null
          paid?: boolean
          paid_at?: string | null
          reason?: string | null
          request_id: string
          status?: string
          tokens_in?: number | null
          tokens_out?: number | null
        }
        Update: {
          actor_id?: string | null
          article_id?: string | null
          chars_in?: number
          chars_out?: number
          cost?: number | null
          cost_currency?: string | null
          cost_source?: string | null
          created_at?: string
          error_code?: string | null
          finished_at?: string | null
          id?: string
          kind?: string
          language?: string | null
          message_id?: string | null
          paid?: boolean
          paid_at?: string | null
          reason?: string | null
          request_id?: string
          status?: string
          tokens_in?: number | null
          tokens_out?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "support_ai_runs_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "support_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_ai_runs_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "support_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      support_ai_settings: {
        Row: {
          customer_enabled: boolean
          daily_budget: number | null
          daily_limit: number
          enabled: boolean
          id: boolean
          last_error_at: string | null
          last_error_code: string | null
          last_success_at: string | null
          max_concurrent: number
          max_context_chars: number
          max_reply_chars: number
          monthly_budget: number | null
          monthly_limit: number
          operator_enabled: boolean
          pause_reason: string | null
          paused_until: string | null
          price_currency: string | null
          price_per_million: number | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          customer_enabled?: boolean
          daily_budget?: number | null
          daily_limit?: number
          enabled?: boolean
          id?: boolean
          last_error_at?: string | null
          last_error_code?: string | null
          last_success_at?: string | null
          max_concurrent?: number
          max_context_chars?: number
          max_reply_chars?: number
          monthly_budget?: number | null
          monthly_limit?: number
          operator_enabled?: boolean
          pause_reason?: string | null
          paused_until?: string | null
          price_currency?: string | null
          price_per_million?: number | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          customer_enabled?: boolean
          daily_budget?: number | null
          daily_limit?: number
          enabled?: boolean
          id?: boolean
          last_error_at?: string | null
          last_error_code?: string | null
          last_success_at?: string | null
          max_concurrent?: number
          max_context_chars?: number
          max_reply_chars?: number
          monthly_budget?: number | null
          monthly_limit?: number
          operator_enabled?: boolean
          pause_reason?: string | null
          paused_until?: string | null
          price_currency?: string | null
          price_per_million?: number | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      support_ai_unanswered: {
        Row: {
          created_at: string
          id: string
          language: string | null
          question: string
          reason: string
          request_id: string
          reviewed_at: string | null
          reviewed_by: string | null
          run_id: string | null
          section: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          language?: string | null
          question?: string
          reason: string
          request_id: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          run_id?: string | null
          section?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          language?: string | null
          question?: string
          reason?: string
          request_id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          run_id?: string | null
          section?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "support_ai_unanswered_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "support_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      support_assignments: {
        Row: {
          actor_id: string | null
          created_at: string
          detail: string | null
          from_operator: string | null
          id: string
          kind: string
          request_id: string
          to_operator: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          created_at?: string
          detail?: string | null
          from_operator?: string | null
          id?: string
          kind: string
          request_id: string
          to_operator?: string | null
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          detail?: string | null
          from_operator?: string | null
          id?: string
          kind?: string
          request_id?: string
          to_operator?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "support_assignments_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "support_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      support_assist_actions: {
        Row: {
          base: Json | null
          client_key: string
          created_at: string
          field: string
          id: string
          operator_id: string
          resolved_at: string | null
          seq: number
          session_id: string
          status: string
          value: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          base?: Json | null
          client_key: string
          created_at?: string
          field: string
          id?: string
          operator_id: string
          resolved_at?: string | null
          seq?: never
          session_id: string
          status?: string
          value: NonNullable<Json>
        }
        Update: {
          base?: Json | null
          client_key?: string
          created_at?: string
          field?: string
          id?: string
          operator_id?: string
          resolved_at?: string | null
          seq?: never
          session_id?: string
          status?: string
          value?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "support_assist_actions_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "support_assist_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      support_assist_events: {
        Row: {
          actor_id: string | null
          actor_type: string
          created_at: string
          detail: NonNullable<Json>
          id: number
          kind: string
          session_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          actor_type: string
          created_at?: string
          detail?: NonNullable<Json>
          id?: never
          kind: string
          session_id: string
        }
        Update: {
          actor_id?: string | null
          actor_type?: string
          created_at?: string
          detail?: NonNullable<Json>
          id?: never
          kind?: string
          session_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_assist_events_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "support_assist_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      support_assist_sessions: {
        Row: {
          client_key: string
          consent_at: string | null
          customer_id: string
          customer_seen_at: string | null
          delete_after: string | null
          duration_minutes: number
          editor_seen_at: string | null
          end_reason: string | null
          ended_at: string | null
          ended_by: string | null
          expires_at: string | null
          id: string
          operator_id: string
          operator_name: string
          product: string
          project_id: string
          project_state: NonNullable<Json>
          purpose: string
          request_expires_at: string
          request_id: string
          requested_at: string
          retention_hold: boolean
          started_at: string | null
          state_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          client_key: string
          consent_at?: string | null
          customer_id: string
          customer_seen_at?: string | null
          delete_after?: string | null
          duration_minutes: number
          editor_seen_at?: string | null
          end_reason?: string | null
          ended_at?: string | null
          ended_by?: string | null
          expires_at?: string | null
          id?: string
          operator_id: string
          operator_name: string
          product: string
          project_id: string
          project_state?: NonNullable<Json>
          purpose: string
          request_expires_at: string
          request_id: string
          requested_at?: string
          retention_hold?: boolean
          started_at?: string | null
          state_at?: string | null
          status?: string
        }
        Update: {
          client_key?: string
          consent_at?: string | null
          customer_id?: string
          customer_seen_at?: string | null
          delete_after?: string | null
          duration_minutes?: number
          editor_seen_at?: string | null
          end_reason?: string | null
          ended_at?: string | null
          ended_by?: string | null
          expires_at?: string | null
          id?: string
          operator_id?: string
          operator_name?: string
          product?: string
          project_id?: string
          project_state?: NonNullable<Json>
          purpose?: string
          request_expires_at?: string
          request_id?: string
          requested_at?: string
          retention_hold?: boolean
          started_at?: string | null
          state_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_assist_sessions_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "support_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      support_assist_settings: {
        Row: {
          duration_minutes: number
          enabled: boolean
          id: boolean
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          duration_minutes?: number
          enabled?: boolean
          id?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          duration_minutes?: number
          enabled?: boolean
          id?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      support_assist_signals: {
        Row: {
          customer_id: string
          operator_id: string
          rev: number
          session_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          customer_id: string
          operator_id: string
          rev?: number
          session_id: string
          updated_at?: string
        }
        Update: {
          customer_id?: string
          operator_id?: string
          rev?: number
          session_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_assist_signals_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: true
            referencedRelation: "support_assist_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      support_attachments: {
        Row: {
          bucket: string | null
          client_key: string
          content_type: string
          created_at: string
          file_name: string
          id: string
          message_id: string
          object_path: string | null
          owner_user_id: string
          request_id: string
          sha256: string | null
          size_bytes: number
          status: string
          stored_at: string | null
          uploaded_by_type: string
        }
        ComputedFields: never
        Insert: {
          bucket?: string | null
          client_key: string
          content_type: string
          created_at?: string
          file_name: string
          id?: string
          message_id: string
          object_path?: string | null
          owner_user_id: string
          request_id: string
          sha256?: string | null
          size_bytes?: number
          status?: string
          stored_at?: string | null
          uploaded_by_type?: string
        }
        Update: {
          bucket?: string | null
          client_key?: string
          content_type?: string
          created_at?: string
          file_name?: string
          id?: string
          message_id?: string
          object_path?: string | null
          owner_user_id?: string
          request_id?: string
          sha256?: string | null
          size_bytes?: number
          status?: string
          stored_at?: string | null
          uploaded_by_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_attachments_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "support_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_attachments_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "support_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      support_chat_attachments: {
        Row: {
          bucket: string | null
          chat_id: string
          client_key: string
          content_type: string
          created_at: string
          file_name: string
          id: string
          message_id: string
          object_path: string | null
          sha256: string | null
          size_bytes: number
          status: string
          stored_at: string | null
          uploaded_by: string
        }
        ComputedFields: never
        Insert: {
          bucket?: string | null
          chat_id: string
          client_key: string
          content_type: string
          created_at?: string
          file_name: string
          id?: string
          message_id: string
          object_path?: string | null
          sha256?: string | null
          size_bytes?: number
          status?: string
          stored_at?: string | null
          uploaded_by: string
        }
        Update: {
          bucket?: string | null
          chat_id?: string
          client_key?: string
          content_type?: string
          created_at?: string
          file_name?: string
          id?: string
          message_id?: string
          object_path?: string | null
          sha256?: string | null
          size_bytes?: number
          status?: string
          stored_at?: string | null
          uploaded_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_chat_attachments_chat_id_fkey"
            columns: ["chat_id"]
            isOneToOne: false
            referencedRelation: "support_chats"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_chat_attachments_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "support_chat_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      support_chat_members: {
        Row: {
          chat_id: string
          created_at: string
          read_at: string | null
          seen_count: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          chat_id: string
          created_at?: string
          read_at?: string | null
          seen_count?: number
          user_id: string
        }
        Update: {
          chat_id?: string
          created_at?: string
          read_at?: string | null
          seen_count?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_chat_members_chat_id_fkey"
            columns: ["chat_id"]
            isOneToOne: false
            referencedRelation: "support_chats"
            referencedColumns: ["id"]
          },
        ]
      }
      support_chat_messages: {
        Row: {
          author_id: string
          author_name: string | null
          body: string
          chat_id: string
          client_key: string
          created_at: string
          expired_at: string | null
          id: string
          kind: string
          request_id: string | null
          seq: number
        }
        ComputedFields: never
        Insert: {
          author_id: string
          author_name?: string | null
          body?: string
          chat_id: string
          client_key: string
          created_at?: string
          expired_at?: string | null
          id?: string
          kind?: string
          request_id?: string | null
          seq?: never
        }
        Update: {
          author_id?: string
          author_name?: string | null
          body?: string
          chat_id?: string
          client_key?: string
          created_at?: string
          expired_at?: string | null
          id?: string
          kind?: string
          request_id?: string | null
          seq?: never
        }
        Relationships: [
          {
            foreignKeyName: "support_chat_messages_chat_id_fkey"
            columns: ["chat_id"]
            isOneToOne: false
            referencedRelation: "support_chats"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_chat_messages_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "support_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      support_chats: {
        Row: {
          created_at: string
          created_by: string | null
          delete_after: string | null
          direct_key: string | null
          id: string
          kind: string
          last_message_at: string | null
          message_count: number
          retention_hold: boolean
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          delete_after?: string | null
          direct_key?: string | null
          id?: string
          kind: string
          last_message_at?: string | null
          message_count?: number
          retention_hold?: boolean
        }
        Update: {
          created_at?: string
          created_by?: string | null
          delete_after?: string | null
          direct_key?: string | null
          id?: string
          kind?: string
          last_message_at?: string | null
          message_count?: number
          retention_hold?: boolean
        }
        Relationships: []
      }
      support_cleanup_files: {
        Row: {
          attachment_id: string
          attempts: number
          created_at: string
          finished_at: string | null
          id: string
          kind: string
          last_error: string | null
          lease_until: string | null
          next_attempt_at: string
          object_path: string
          status: string
        }
        ComputedFields: never
        Insert: {
          attachment_id: string
          attempts?: number
          created_at?: string
          finished_at?: string | null
          id?: string
          kind: string
          last_error?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          object_path: string
          status?: string
        }
        Update: {
          attachment_id?: string
          attempts?: number
          created_at?: string
          finished_at?: string | null
          id?: string
          kind?: string
          last_error?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          object_path?: string
          status?: string
        }
        Relationships: []
      }
      support_cleanup_runs: {
        Row: {
          counts: NonNullable<Json>
          error: string | null
          files_deleted: number
          files_failed: number
          finished_at: string | null
          id: string
          started_at: string
          status: string
        }
        ComputedFields: never
        Insert: {
          counts?: NonNullable<Json>
          error?: string | null
          files_deleted?: number
          files_failed?: number
          finished_at?: string | null
          id?: string
          started_at?: string
          status?: string
        }
        Update: {
          counts?: NonNullable<Json>
          error?: string | null
          files_deleted?: number
          files_failed?: number
          finished_at?: string | null
          id?: string
          started_at?: string
          status?: string
        }
        Relationships: []
      }
      support_desk_signals: {
        Row: {
          rev: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          rev?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          rev?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      support_kb_articles: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          body: string
          created_at: string
          created_by: string | null
          enabled: boolean
          id: string
          keywords: string
          kind: string
          language: string
          product: string
          status: string
          title: string
          topic: string | null
          updated_at: string
          updated_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          body: string
          created_at?: string
          created_by?: string | null
          enabled?: boolean
          id?: string
          keywords?: string
          kind: string
          language: string
          product?: string
          status?: string
          title: string
          topic?: string | null
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          body?: string
          created_at?: string
          created_by?: string | null
          enabled?: boolean
          id?: string
          keywords?: string
          kind?: string
          language?: string
          product?: string
          status?: string
          title?: string
          topic?: string | null
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: []
      }
      support_kb_history: {
        Row: {
          action: string
          actor_id: string | null
          article_id: string
          created_at: string
          id: string
          snapshot: NonNullable<Json>
          version: number
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          article_id: string
          created_at?: string
          id?: string
          snapshot: NonNullable<Json>
          version: number
        }
        Update: {
          action?: string
          actor_id?: string | null
          article_id?: string
          created_at?: string
          id?: string
          snapshot?: NonNullable<Json>
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "support_kb_history_article_id_fkey"
            columns: ["article_id"]
            isOneToOne: false
            referencedRelation: "support_kb_articles"
            referencedColumns: ["id"]
          },
        ]
      }
      support_messages: {
        Row: {
          author_id: string | null
          author_name: string | null
          author_type: string
          body: string
          client_key: string
          created_at: string
          expired_at: string | null
          id: string
          internal: boolean
          language: string | null
          meta: NonNullable<Json>
          request_id: string
          seq: number
          translations: Json | null
        }
        ComputedFields: never
        Insert: {
          author_id?: string | null
          author_name?: string | null
          author_type: string
          body?: string
          client_key: string
          created_at?: string
          expired_at?: string | null
          id?: string
          internal?: boolean
          language?: string | null
          meta?: NonNullable<Json>
          request_id: string
          seq?: never
          translations?: Json | null
        }
        Update: {
          author_id?: string | null
          author_name?: string | null
          author_type?: string
          body?: string
          client_key?: string
          created_at?: string
          expired_at?: string | null
          id?: string
          internal?: boolean
          language?: string | null
          meta?: NonNullable<Json>
          request_id?: string
          seq?: never
          translations?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "support_messages_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "support_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      support_monitor_settings: {
        Row: {
          alert_errors: boolean
          alert_failures: boolean
          alert_no_operators: boolean
          alert_spending: boolean
          alert_unanswered: boolean
          alert_workload: boolean
          cleanup_batch: number
          cleanup_enabled: boolean
          email_enabled: boolean
          email_to: string | null
          id: boolean
          overdue_minutes: number
          spend_warn_percent: number
          updated_at: string
          updated_by: string | null
          workload_threshold: number
        }
        ComputedFields: never
        Insert: {
          alert_errors?: boolean
          alert_failures?: boolean
          alert_no_operators?: boolean
          alert_spending?: boolean
          alert_unanswered?: boolean
          alert_workload?: boolean
          cleanup_batch?: number
          cleanup_enabled?: boolean
          email_enabled?: boolean
          email_to?: string | null
          id?: boolean
          overdue_minutes?: number
          spend_warn_percent?: number
          updated_at?: string
          updated_by?: string | null
          workload_threshold?: number
        }
        Update: {
          alert_errors?: boolean
          alert_failures?: boolean
          alert_no_operators?: boolean
          alert_spending?: boolean
          alert_unanswered?: boolean
          alert_workload?: boolean
          cleanup_batch?: number
          cleanup_enabled?: boolean
          email_enabled?: boolean
          email_to?: string | null
          id?: boolean
          overdue_minutes?: number
          spend_warn_percent?: number
          updated_at?: string
          updated_by?: string | null
          workload_threshold?: number
        }
        Relationships: []
      }
      support_note_signals: {
        Row: {
          request_id: string
          rev: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          request_id: string
          rev?: number
          updated_at?: string
        }
        Update: {
          request_id?: string
          rev?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_note_signals_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: true
            referencedRelation: "support_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      support_notes: {
        Row: {
          author_id: string
          author_name: string | null
          body: string
          client_key: string
          created_at: string
          id: string
          request_id: string
        }
        ComputedFields: never
        Insert: {
          author_id: string
          author_name?: string | null
          body: string
          client_key: string
          created_at?: string
          id?: string
          request_id: string
        }
        Update: {
          author_id?: string
          author_name?: string | null
          body?: string
          client_key?: string
          created_at?: string
          id?: string
          request_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_notes_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "support_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      support_operator_events: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          details: NonNullable<Json>
          id: string
          operator_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          id?: string
          operator_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          id?: string
          operator_id?: string | null
        }
        Relationships: []
      }
      support_operators: {
        Row: {
          active: boolean
          availability: string
          created_at: string
          created_by: string | null
          deactivated_at: string | null
          display_name: string
          employee_name: string
          job_title: string | null
          last_assigned_at: string | null
          last_seen_at: string | null
          max_active: number | null
          permissions: string[]
          products: string[]
          updated_at: string
          updated_by: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          availability?: string
          created_at?: string
          created_by?: string | null
          deactivated_at?: string | null
          display_name: string
          employee_name: string
          job_title?: string | null
          last_assigned_at?: string | null
          last_seen_at?: string | null
          max_active?: number | null
          permissions?: string[]
          products?: string[]
          updated_at?: string
          updated_by?: string | null
          user_id: string
        }
        Update: {
          active?: boolean
          availability?: string
          created_at?: string
          created_by?: string | null
          deactivated_at?: string | null
          display_name?: string
          employee_name?: string
          job_title?: string | null
          last_assigned_at?: string | null
          last_seen_at?: string | null
          max_active?: number | null
          permissions?: string[]
          products?: string[]
          updated_at?: string
          updated_by?: string | null
          user_id?: string
        }
        Relationships: []
      }
      support_ratings: {
        Row: {
          ai_only: boolean
          comment: string | null
          created_at: string
          current: boolean
          id: string
          operator_id: string | null
          rating: number
          request_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          ai_only?: boolean
          comment?: string | null
          created_at?: string
          current?: boolean
          id?: string
          operator_id?: string | null
          rating: number
          request_id: string
          user_id: string
        }
        Update: {
          ai_only?: boolean
          comment?: string | null
          created_at?: string
          current?: boolean
          id?: string
          operator_id?: string | null
          rating?: number
          request_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_ratings_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "support_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      support_request_reads: {
        Row: {
          read_at: string
          request_id: string
          seen_count: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          read_at?: string
          request_id: string
          seen_count?: number
          user_id: string
        }
        Update: {
          read_at?: string
          request_id?: string
          seen_count?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_request_reads_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "support_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      support_requests: {
        Row: {
          ai_answers: number
          ai_handover_at: string | null
          ai_handover_reason: string | null
          ai_state: string
          assigned_at: string | null
          assigned_to: string | null
          category: string | null
          closed_at: string | null
          closed_by_type: string | null
          content_expired_at: string | null
          create_key: string
          created_at: string
          customer_last_read_at: string | null
          customer_message_count: number
          customer_unread_count: number
          delete_after: string | null
          error_reference: string | null
          first_response_at: string | null
          generation_id: string | null
          id: string
          language: string
          last_author_type: string
          last_message_at: string
          last_message_preview: string | null
          message_count: number
          order_id: string | null
          page_path: string | null
          priority: string
          project_id: string | null
          reference: string
          retention_hold: boolean
          retention_hold_at: string | null
          retention_hold_by: string | null
          section: string | null
          staff_unread_count: number
          status: string
          subject: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          ai_answers?: number
          ai_handover_at?: string | null
          ai_handover_reason?: string | null
          ai_state?: string
          assigned_at?: string | null
          assigned_to?: string | null
          category?: string | null
          closed_at?: string | null
          closed_by_type?: string | null
          content_expired_at?: string | null
          create_key: string
          created_at?: string
          customer_last_read_at?: string | null
          customer_message_count?: number
          customer_unread_count?: number
          delete_after?: string | null
          error_reference?: string | null
          first_response_at?: string | null
          generation_id?: string | null
          id?: string
          language?: string
          last_author_type?: string
          last_message_at?: string
          last_message_preview?: string | null
          message_count?: number
          order_id?: string | null
          page_path?: string | null
          priority?: string
          project_id?: string | null
          reference?: string
          retention_hold?: boolean
          retention_hold_at?: string | null
          retention_hold_by?: string | null
          section?: string | null
          staff_unread_count?: number
          status?: string
          subject: string
          updated_at?: string
          user_id: string
        }
        Update: {
          ai_answers?: number
          ai_handover_at?: string | null
          ai_handover_reason?: string | null
          ai_state?: string
          assigned_at?: string | null
          assigned_to?: string | null
          category?: string | null
          closed_at?: string | null
          closed_by_type?: string | null
          content_expired_at?: string | null
          create_key?: string
          created_at?: string
          customer_last_read_at?: string | null
          customer_message_count?: number
          customer_unread_count?: number
          delete_after?: string | null
          error_reference?: string | null
          first_response_at?: string | null
          generation_id?: string | null
          id?: string
          language?: string
          last_author_type?: string
          last_message_at?: string
          last_message_preview?: string | null
          message_count?: number
          order_id?: string | null
          page_path?: string | null
          priority?: string
          project_id?: string | null
          reference?: string
          retention_hold?: boolean
          retention_hold_at?: string | null
          retention_hold_by?: string | null
          section?: string | null
          staff_unread_count?: number
          status?: string
          subject?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      support_retention_settings: {
        Row: {
          category: string
          days: number | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          category: string
          days?: number | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          category?: string
          days?: number | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      support_settings: {
        Row: {
          auto_assign: boolean
          default_max_active: number
          id: boolean
          presence_seconds: number
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          auto_assign?: boolean
          default_max_active?: number
          id?: boolean
          presence_seconds?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          auto_assign?: boolean
          default_max_active?: number
          id?: boolean
          presence_seconds?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      support_staff_languages: {
        Row: {
          language: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          language: string
          updated_at?: string
          user_id: string
        }
        Update: {
          language?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      support_status_history: {
        Row: {
          actor_id: string | null
          actor_type: string
          created_at: string
          from_status: string | null
          id: string
          note: string | null
          request_id: string
          to_status: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          actor_type: string
          created_at?: string
          from_status?: string | null
          id?: string
          note?: string | null
          request_id: string
          to_status: string
        }
        Update: {
          actor_id?: string | null
          actor_type?: string
          created_at?: string
          from_status?: string | null
          id?: string
          note?: string | null
          request_id?: string
          to_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_status_history_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "support_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      support_translation_settings: {
        Row: {
          customer_enabled: boolean
          daily_char_limit: number | null
          enabled: boolean
          id: boolean
          internal_enabled: boolean
          last_error_at: string | null
          last_error_code: string | null
          last_success_at: string | null
          monthly_char_limit: number | null
          pause_reason: string | null
          paused_until: string | null
          price_currency: string | null
          price_per_million: number | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          customer_enabled?: boolean
          daily_char_limit?: number | null
          enabled?: boolean
          id?: boolean
          internal_enabled?: boolean
          last_error_at?: string | null
          last_error_code?: string | null
          last_success_at?: string | null
          monthly_char_limit?: number | null
          pause_reason?: string | null
          paused_until?: string | null
          price_currency?: string | null
          price_per_million?: number | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          customer_enabled?: boolean
          daily_char_limit?: number | null
          enabled?: boolean
          id?: boolean
          internal_enabled?: boolean
          last_error_at?: string | null
          last_error_code?: string | null
          last_success_at?: string | null
          monthly_char_limit?: number | null
          pause_reason?: string | null
          paused_until?: string | null
          price_currency?: string | null
          price_per_million?: number | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      support_translation_usage: {
        Row: {
          area: string
          chars: number
          day: string
          failures: number
          messages: number
          requests: number
        }
        ComputedFields: never
        Insert: {
          area: string
          chars?: number
          day: string
          failures?: number
          messages?: number
          requests?: number
        }
        Update: {
          area?: string
          chars?: number
          day?: string
          failures?: number
          messages?: number
          requests?: number
        }
        Relationships: []
      }
      support_translations: {
        Row: {
          area: string
          attempts: number
          body: string | null
          chars: number
          created_at: string
          detected_lang: string | null
          error_code: string | null
          lease_token: string | null
          lease_until: string | null
          next_attempt_at: string
          scope_id: string
          source_id: string
          source_kind: string
          status: string
          target_lang: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          area: string
          attempts?: number
          body?: string | null
          chars?: number
          created_at?: string
          detected_lang?: string | null
          error_code?: string | null
          lease_token?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          scope_id: string
          source_id: string
          source_kind: string
          status?: string
          target_lang: string
          updated_at?: string
        }
        Update: {
          area?: string
          attempts?: number
          body?: string | null
          chars?: number
          created_at?: string
          detected_lang?: string | null
          error_code?: string | null
          lease_token?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          scope_id?: string
          source_id?: string
          source_kind?: string
          status?: string
          target_lang?: string
          updated_at?: string
        }
        Relationships: []
      }
      tariff_settings: {
        Row: {
          created_at: string
          credits: number
          id: string
          key: string
          product: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          credits: number
          id?: string
          key: string
          product: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          credits?: number
          id?: string
          key?: string
          product?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      user_card_attempt_sessions: {
        Row: {
          attempts_used: number
          card_id: string | null
          closed_at: string | null
          completed_at: string | null
          created_at: string
          delivered_card_id: string | null
          delivery_channel: string | null
          delivery_snapshot: Json | null
          extra_packs: number
          free_grant: boolean
          free_order_id: string | null
          generation_package_id: string | null
          id: string
          music_briefs: NonNullable<Json>
          music_files_deleted_at: string | null
          paid_attempts: number
          paid_credits: number
          purge_after: string | null
          retention_started_at: string | null
          selected_at_ms: number | null
          session_key: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempts_used?: number
          card_id?: string | null
          closed_at?: string | null
          completed_at?: string | null
          created_at?: string
          delivered_card_id?: string | null
          delivery_channel?: string | null
          delivery_snapshot?: Json | null
          extra_packs?: number
          free_grant?: boolean
          free_order_id?: string | null
          generation_package_id?: string | null
          id?: string
          music_briefs?: NonNullable<Json>
          music_files_deleted_at?: string | null
          paid_attempts?: number
          paid_credits?: number
          purge_after?: string | null
          retention_started_at?: string | null
          selected_at_ms?: number | null
          session_key: string
          updated_at?: string
          user_id: string
        }
        Update: {
          attempts_used?: number
          card_id?: string | null
          closed_at?: string | null
          completed_at?: string | null
          created_at?: string
          delivered_card_id?: string | null
          delivery_channel?: string | null
          delivery_snapshot?: Json | null
          extra_packs?: number
          free_grant?: boolean
          free_order_id?: string | null
          generation_package_id?: string | null
          id?: string
          music_briefs?: NonNullable<Json>
          music_files_deleted_at?: string | null
          paid_attempts?: number
          paid_credits?: number
          purge_after?: string | null
          retention_started_at?: string | null
          selected_at_ms?: number | null
          session_key?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_card_attempt_sessions_card_id_fkey"
            columns: ["card_id"]
            isOneToOne: false
            referencedRelation: "user_greeting_cards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_card_attempt_sessions_generation_package_id_fkey"
            columns: ["generation_package_id"]
            isOneToOne: false
            referencedRelation: "user_card_attempt_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      user_card_drafts: {
        Row: {
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          greeting_text: string
          id: string
          keywords: string[]
          order_purge_after: string | null
          order_retention_started_at: string | null
          permanently_deleted_at: string | null
          prompt: string
          purge_after: string | null
          restored_at: string | null
          restored_by: string | null
          restored_to_card_id: string | null
          source_card_id: string | null
          source_session_key: string | null
          source_storage_bucket: string | null
          source_storage_path: string | null
          storage_bucket: string
          storage_path: string
          user_email: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          greeting_text?: string
          id?: string
          keywords?: string[]
          order_purge_after?: string | null
          order_retention_started_at?: string | null
          permanently_deleted_at?: string | null
          prompt?: string
          purge_after?: string | null
          restored_at?: string | null
          restored_by?: string | null
          restored_to_card_id?: string | null
          source_card_id?: string | null
          source_session_key?: string | null
          source_storage_bucket?: string | null
          source_storage_path?: string | null
          storage_bucket?: string
          storage_path: string
          user_email?: string | null
          user_id?: string | null
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          greeting_text?: string
          id?: string
          keywords?: string[]
          order_purge_after?: string | null
          order_retention_started_at?: string | null
          permanently_deleted_at?: string | null
          prompt?: string
          purge_after?: string | null
          restored_at?: string | null
          restored_by?: string | null
          restored_to_card_id?: string | null
          source_card_id?: string | null
          source_session_key?: string | null
          source_storage_bucket?: string | null
          source_storage_path?: string | null
          storage_bucket?: string
          storage_path?: string
          user_email?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      user_card_events: {
        Row: {
          card_id: string
          channel: string | null
          created_at: string
          event_type: string
          id: string
          metadata: NonNullable<Json>
          owner_user_id: string
        }
        ComputedFields: never
        Insert: {
          card_id: string
          channel?: string | null
          created_at?: string
          event_type: string
          id?: string
          metadata?: NonNullable<Json>
          owner_user_id: string
        }
        Update: {
          card_id?: string
          channel?: string | null
          created_at?: string
          event_type?: string
          id?: string
          metadata?: NonNullable<Json>
          owner_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_card_events_card_id_fkey"
            columns: ["card_id"]
            isOneToOne: false
            referencedRelation: "user_greeting_cards"
            referencedColumns: ["id"]
          },
        ]
      }
      user_entitlements: {
        Row: {
          created_at: string
          first_free_greeting_order_id: string | null
          first_free_greeting_product_type: string | null
          first_free_greeting_used: boolean
          first_free_greeting_used_at: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          first_free_greeting_order_id?: string | null
          first_free_greeting_product_type?: string | null
          first_free_greeting_used?: boolean
          first_free_greeting_used_at?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          first_free_greeting_order_id?: string | null
          first_free_greeting_product_type?: string | null
          first_free_greeting_used?: boolean
          first_free_greeting_used_at?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_entitlements_first_free_greeting_order_id_fkey"
            columns: ["first_free_greeting_order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      user_greeting_cards: {
        Row: {
          attempt_session_key: string | null
          card_kind: string
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          delivered_at: string | null
          delivered_final_storage_bucket: string | null
          delivered_final_storage_path: string | null
          delivered_media_type: string
          file_size: number | null
          final_storage_bucket: string | null
          final_storage_path: string | null
          generation_package_id: string | null
          greeting_mode: string
          greeting_text: string
          id: string
          is_favorite: boolean
          is_shared: boolean
          keywords: string[]
          language: string
          last_viewed_at: string | null
          permanently_deleted_at: string | null
          prompt: string
          purge_after: string | null
          recovered_at: string | null
          recovered_by: string | null
          reference_photo_ids: string[] | null
          reference_session_key: string | null
          retention_started_at: string | null
          scheduled_send_at: string | null
          share_slug: string | null
          source_card_id: string | null
          status: string
          storage_bucket: string
          storage_path: string
          storage_routing: string | null
          text_design: NonNullable<Json>
          title: string | null
          updated_at: string
          user_id: string
          view_count: number
        }
        ComputedFields: never
        Insert: {
          attempt_session_key?: string | null
          card_kind?: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          delivered_at?: string | null
          delivered_final_storage_bucket?: string | null
          delivered_final_storage_path?: string | null
          delivered_media_type?: string
          file_size?: number | null
          final_storage_bucket?: string | null
          final_storage_path?: string | null
          generation_package_id?: string | null
          greeting_mode?: string
          greeting_text?: string
          id?: string
          is_favorite?: boolean
          is_shared?: boolean
          keywords?: string[]
          language?: string
          last_viewed_at?: string | null
          permanently_deleted_at?: string | null
          prompt?: string
          purge_after?: string | null
          recovered_at?: string | null
          recovered_by?: string | null
          reference_photo_ids?: string[] | null
          reference_session_key?: string | null
          retention_started_at?: string | null
          scheduled_send_at?: string | null
          share_slug?: string | null
          source_card_id?: string | null
          status?: string
          storage_bucket?: string
          storage_path: string
          storage_routing?: string | null
          text_design?: NonNullable<Json>
          title?: string | null
          updated_at?: string
          user_id: string
          view_count?: number
        }
        Update: {
          attempt_session_key?: string | null
          card_kind?: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          delivered_at?: string | null
          delivered_final_storage_bucket?: string | null
          delivered_final_storage_path?: string | null
          delivered_media_type?: string
          file_size?: number | null
          final_storage_bucket?: string | null
          final_storage_path?: string | null
          generation_package_id?: string | null
          greeting_mode?: string
          greeting_text?: string
          id?: string
          is_favorite?: boolean
          is_shared?: boolean
          keywords?: string[]
          language?: string
          last_viewed_at?: string | null
          permanently_deleted_at?: string | null
          prompt?: string
          purge_after?: string | null
          recovered_at?: string | null
          recovered_by?: string | null
          reference_photo_ids?: string[] | null
          reference_session_key?: string | null
          retention_started_at?: string | null
          scheduled_send_at?: string | null
          share_slug?: string | null
          source_card_id?: string | null
          status?: string
          storage_bucket?: string
          storage_path?: string
          storage_routing?: string | null
          text_design?: NonNullable<Json>
          title?: string | null
          updated_at?: string
          user_id?: string
          view_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "user_greeting_cards_generation_package_id_fkey"
            columns: ["generation_package_id"]
            isOneToOne: false
            referencedRelation: "user_card_attempt_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      voice_library: {
        Row: {
          category: string | null
          created_at: string
          description: string | null
          display_name: string | null
          external_voice_id: string
          gender: string | null
          id: string
          imported_at: string
          is_active: boolean
          labels: NonNullable<Json>
          language: string | null
          model_compatibility: string[]
          name: string
          provider: string
          provider_preview_url: string | null
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category?: string | null
          created_at?: string
          description?: string | null
          display_name?: string | null
          external_voice_id: string
          gender?: string | null
          id?: string
          imported_at?: string
          is_active?: boolean
          labels?: NonNullable<Json>
          language?: string | null
          model_compatibility?: string[]
          name: string
          provider?: string
          provider_preview_url?: string | null
          sort_order?: number
          updated_at?: string
        }
        Update: {
          category?: string | null
          created_at?: string
          description?: string | null
          display_name?: string | null
          external_voice_id?: string
          gender?: string | null
          id?: string
          imported_at?: string
          is_active?: boolean
          labels?: NonNullable<Json>
          language?: string | null
          model_compatibility?: string[]
          name?: string
          provider?: string
          provider_preview_url?: string | null
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      voice_model_tests: {
        Row: {
          admin_user_id: string
          character_count: number
          created_at: string
          credits_used: number
          duration_seconds: number
          error_message: string | null
          generation_ms: number
          id: string
          is_favorite: boolean
          language: string
          mime_type: string | null
          model_key: string
          model_label: string | null
          notes: string | null
          provider: string
          rating: number | null
          status: string
          storage_bucket: string | null
          storage_path: string | null
          text_content: string
          updated_at: string
          voice_id: string
          voice_name: string | null
        }
        ComputedFields: never
        Insert: {
          admin_user_id: string
          character_count?: number
          created_at?: string
          credits_used?: number
          duration_seconds?: number
          error_message?: string | null
          generation_ms?: number
          id?: string
          is_favorite?: boolean
          language: string
          mime_type?: string | null
          model_key: string
          model_label?: string | null
          notes?: string | null
          provider: string
          rating?: number | null
          status?: string
          storage_bucket?: string | null
          storage_path?: string | null
          text_content: string
          updated_at?: string
          voice_id: string
          voice_name?: string | null
        }
        Update: {
          admin_user_id?: string
          character_count?: number
          created_at?: string
          credits_used?: number
          duration_seconds?: number
          error_message?: string | null
          generation_ms?: number
          id?: string
          is_favorite?: boolean
          language?: string
          mime_type?: string | null
          model_key?: string
          model_label?: string | null
          notes?: string | null
          provider?: string
          rating?: number | null
          status?: string
          storage_bucket?: string | null
          storage_path?: string | null
          text_content?: string
          updated_at?: string
          voice_id?: string
          voice_name?: string | null
        }
        Relationships: []
      }
      voice_models: {
        Row: {
          created_at: string
          credit_multiplier: number
          description: string | null
          id: string
          label: string
          model_key: string
          provider: string
          sort_order: number
          status: string
          updated_at: string
          usd_per_1000_credits: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          credit_multiplier?: number
          description?: string | null
          id?: string
          label: string
          model_key: string
          provider: string
          sort_order?: number
          status?: string
          updated_at?: string
          usd_per_1000_credits?: number
        }
        Update: {
          created_at?: string
          credit_multiplier?: number
          description?: string | null
          id?: string
          label?: string
          model_key?: string
          provider?: string
          sort_order?: number
          status?: string
          updated_at?: string
          usd_per_1000_credits?: number
        }
        Relationships: []
      }
      voice_previews: {
        Row: {
          character_count: number
          created_at: string
          duration_seconds: number
          generated_at: string
          id: string
          language: string
          mime_type: string
          model_key: string | null
          sample_text: string | null
          storage_bucket: string
          storage_path: string
          updated_at: string
          voice_id: string
        }
        ComputedFields: never
        Insert: {
          character_count?: number
          created_at?: string
          duration_seconds?: number
          generated_at?: string
          id?: string
          language: string
          mime_type?: string
          model_key?: string | null
          sample_text?: string | null
          storage_bucket?: string
          storage_path: string
          updated_at?: string
          voice_id: string
        }
        Update: {
          character_count?: number
          created_at?: string
          duration_seconds?: number
          generated_at?: string
          id?: string
          language?: string
          mime_type?: string
          model_key?: string | null
          sample_text?: string | null
          storage_bucket?: string
          storage_path?: string
          updated_at?: string
          voice_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "voice_previews_voice_id_fkey"
            columns: ["voice_id"]
            isOneToOne: false
            referencedRelation: "voice_library"
            referencedColumns: ["id"]
          },
        ]
      }
      voice_previews_dispatch_config: {
        Row: {
          enabled: boolean
          id: boolean
          secret: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          id?: boolean
          secret?: string
          updated_at?: string
        }
        Update: {
          enabled?: boolean
          id?: boolean
          secret?: string
          updated_at?: string
        }
        Relationships: []
      }
      voice_profiles: {
        Row: {
          consent_confirmed_at: string | null
          created_at: string
          deleted_at: string | null
          display_name: string
          id: string
          provider_reference: string | null
          retention_until: string | null
          source_asset_id: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          consent_confirmed_at?: string | null
          created_at?: string
          deleted_at?: string | null
          display_name: string
          id?: string
          provider_reference?: string | null
          retention_until?: string | null
          source_asset_id?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          consent_confirmed_at?: string | null
          created_at?: string
          deleted_at?: string | null
          display_name?: string
          id?: string
          provider_reference?: string | null
          retention_until?: string | null
          source_asset_id?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "voice_profiles_source_asset_id_fkey"
            columns: ["source_asset_id"]
            isOneToOne: false
            referencedRelation: "media_assets"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      admin_create_card_members: {
        Row: {
          created_at: string | null
          deleted_at: string | null
          delivered_at: string | null
          id: string | null
          identity_id: string | null
          kind: string | null
          order_key: string | null
          permanently_deleted_at: string | null
          purge_after: string | null
          root_id: string | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      admin_create_card_pending: {
        Row: {
          id: string | null
          order_key: string | null
          state: string | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      admin_create_card_summaries: {
        Row: {
          completed_at: string | null
          completed_count: number | null
          created_at: string | null
          delivered_card_id: string | null
          delivery_channel: string | null
          delivery_identity_reliable: boolean | null
          historical_unknown: boolean | null
          id: string | null
          key: string | null
          package_id: string | null
          paid_credits: number | null
          pending_count: number | null
          purchase_at: string | null
          purchased_generations: number | null
          purge_after: string | null
          remaining_generations: number | null
          session_key: string | null
          status: string | null
          total_images: number | null
          unfinished_count: number | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      admin_create_card_units: {
        Row: {
          attempts_used: number | null
          charged: number | null
          closed_at: string | null
          completed_at: string | null
          created_at: string | null
          delivered_card_id: string | null
          delivery_channel: string | null
          free_grant: boolean | null
          historical_unknown: boolean | null
          id: string | null
          key: string | null
          next_purchase_at: string | null
          package_id: string | null
          purchase_at: string | null
          purchased: number | null
          purge_after: string | null
          session_key: string | null
          total_allowance: number | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      content_marked_copy_files: {
        Row: {
          bucket: string | null
          created_at: string | null
          id: string | null
          order_id: string | null
          original_category: string | null
          original_deleted_at: string | null
          original_file_id: string | null
          original_permanently_deleted: boolean | null
          original_recycle_deadline: string | null
          original_source_table: string | null
          owner_user_id: string | null
          path: string | null
          product: string | null
          project_id: string | null
          record_id: string | null
          sha256: string | null
          size: number | null
          source_bucket: string | null
          source_path: string | null
          state: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "content_marked_copies_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: false
            referencedRelation: "content_marking_records"
            referencedColumns: ["id"]
          },
        ]
      }
      content_marking_backlog: {
        Row: {
          attempts: number | null
          bucket: string | null
          content_created_at: string | null
          content_ref: string | null
          content_time_source: string | null
          enqueued_at: string | null
          id: string | null
          path: string | null
          product: string | null
          project_id: string | null
          usage: string | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      storage_file_refs: {
        Row: {
          bucket: string | null
          category: string | null
          created_at: string | null
          deleted_at: string | null
          delivered_at: string | null
          delivery_status: string | null
          file_id: string | null
          object_path: string | null
          owner_user_id: string | null
          permanently_deleted: boolean | null
          product: string | null
          project_id: string | null
          recycle_deadline: string | null
          source_table: string | null
          stage: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      storage_file_registry: {
        Row: {
          backup_last_error: string | null
          backup_provider: string | null
          backup_retry_count: number | null
          backup_status: string | null
          backup_verified_at: string | null
          bucket: string | null
          category: string | null
          cleanup_state: string | null
          created_at: string | null
          deleted_at: string | null
          delivered_at: string | null
          delivery_status: string | null
          file_id: string | null
          object_path: string | null
          owner_user_id: string | null
          ownership_state: string | null
          permanently_deleted: boolean | null
          primary_provider: string | null
          primary_status: string | null
          primary_verified_at: string | null
          product: string | null
          project_id: string | null
          recycle_deadline: string | null
          sha256_state: string | null
          size_bytes: number | null
          source_table: string | null
          stage: string | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      accounting_access_list: { Args: { p_actor: string }; Returns: Json }
      accounting_access_set: {
        Args: {
          p_active: boolean
          p_actor: string
          p_expected_version: number
          p_note: string
          p_permissions: string[]
          p_user: string
        }
        Returns: Json
      }
      accounting_antivirus_save: {
        Args: { p_actor: string; p_enabled: boolean }
        Returns: Json
      }
      accounting_balance_gap: {
        Args: {
          p_account: string
          p_at: string
          p_currency: string
          p_edge: string
          p_engines: Json
        }
        Returns: Json
      }
      accounting_balance_review: {
        Args: {
          p_actor: string
          p_engines: Json
          p_from: string
          p_pairs?: number
        }
        Returns: Json
      }
      accounting_can: {
        Args: { p_perm: string; p_user: string }
        Returns: boolean
      }
      accounting_can_see_record: {
        Args: { p_actor: string; p_record: string }
        Returns: boolean
      }
      accounting_capture_event: {
        Args: { p_connection: string; p_event: Json; p_history: boolean }
        Returns: Json
      }
      accounting_capture_process: { Args: { p_limit: number }; Returns: Json }
      accounting_capture_row: {
        Args: { p_connection: string; p_history: boolean; p_row: string }
        Returns: Json
      }
      accounting_category_save: {
        Args: {
          p_actor: string
          p_expected_version: number
          p_id: string
          p_value: Json
        }
        Returns: Json
      }
      accounting_charity_attach: {
        Args: { p_n: Json; p_record: string }
        Returns: undefined
      }
      accounting_charity_collections: {
        Args: {
          p_actor: string
          p_limit: number
          p_offset: number
          p_search: string
        }
        Returns: Json
      }
      accounting_charity_details: { Args: { p_record: string }; Returns: Json }
      accounting_charity_duplicate: {
        Args: { p_exclude: string; p_n: Json; p_similar_ok: boolean }
        Returns: string
      }
      accounting_charity_normalize: {
        Args: { p_value: Json; p_zone: string }
        Returns: Json
      }
      accounting_charity_summary: {
        Args: {
          p_actor: string
          p_from: string
          p_period: string
          p_to: string
        }
        Returns: Json
      }
      accounting_charity_transfer_add: {
        Args: { p_actor: string; p_value: Json }
        Returns: Json
      }
      accounting_charity_transfer_correct: {
        Args: { p_actor: string; p_record: string; p_value: Json }
        Returns: Json
      }
      accounting_charity_transfers: {
        Args: {
          p_actor: string
          p_before_at: string
          p_before_id: string
          p_filter: Json
          p_from: string
          p_limit: number
          p_to: string
        }
        Returns: Json
      }
      accounting_connection_source: { Args: { p_key: string }; Returns: string }
      accounting_control_acknowledge: {
        Args: { p_actor: string; p_warning: string }
        Returns: Json
      }
      accounting_control_claim: {
        Args: { p_actor: string; p_manual: boolean }
        Returns: Json
      }
      accounting_control_finish: {
        Args: {
          p_error: string
          p_findings: Json
          p_ok: boolean
          p_results: Json
          p_token: string
        }
        Returns: Json
      }
      accounting_control_perms: { Args: { p_user: string }; Returns: string[] }
      accounting_control_read: {
        Args: { p_actor: string; p_filter: Json }
        Returns: Json
      }
      accounting_control_rules: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      accounting_control_settings_json: {
        Args: {
          s: Omit<
            Database["public"]["Tables"]["accounting_control_settings"]["Row"],
            Database["public"]["Tables"]["accounting_control_settings"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      accounting_control_settings_save: {
        Args: { p_actor: string; p_expected_version: number; p_value: Json }
        Returns: Json
      }
      accounting_conversion_get: {
        Args: { p_actor: string; p_record: string }
        Returns: Json
      }
      accounting_conversion_set: {
        Args: { p_actor: string; p_record: string; p_value: Json }
        Returns: Json
      }
      accounting_credit_consolidate: {
        Args: { p_actor: string; p_month: string }
        Returns: Json
      }
      accounting_credit_summary: {
        Args: { p_actor: string; p_from: string; p_to: string }
        Returns: Json
      }
      accounting_day_moment: {
        Args: { p_day: string; p_zone: string }
        Returns: string
      }
      accounting_deadline_date: {
        Args: { p_day: string; p_zone: string }
        Returns: string
      }
      accounting_deadline_set: {
        Args: { p_actor: string; p_record: string; p_value: Json }
        Returns: Json
      }
      accounting_department_save: {
        Args: {
          p_actor: string
          p_expected_version: number
          p_id: string
          p_value: Json
        }
        Returns: Json
      }
      accounting_document_archive: {
        Args: {
          p_actor: string
          p_archive: boolean
          p_id: string
          p_reason: string
        }
        Returns: Json
      }
      accounting_document_begin: {
        Args: { p_actor: string; p_client_key: string; p_value: Json }
        Returns: Json
      }
      accounting_document_check_claim: {
        Args: {
          p_actor: string
          p_etag: string
          p_id: string
          p_purpose: string
          p_size: number
          p_token: string
        }
        Returns: Json
      }
      accounting_document_check_finish: {
        Args: {
          p_actor: string
          p_bytes: number
          p_checksum: string
          p_id: string
          p_token: string
        }
        Returns: Json
      }
      accounting_document_check_release: {
        Args: { p_id: string; p_token: string }
        Returns: undefined
      }
      accounting_document_check_save: {
        Args: { p_id: string; p_offset: number; p_token: string; p_words: Json }
        Returns: Json
      }
      accounting_document_date: { Args: { p_text: string }; Returns: string }
      accounting_document_delete_claim: {
        Args: {
          p_actor: string
          p_confirmation: string
          p_id: string
          p_reason: string
          p_token: string
        }
        Returns: Json
      }
      accounting_document_delete_finish: {
        Args: {
          p_actor: string
          p_backup: string
          p_error: string
          p_operation: string
          p_primary: string
          p_token: string
          p_touched: boolean
        }
        Returns: Json
      }
      accounting_document_deletion_block: {
        Args: {
          d: Omit<
            Database["public"]["Tables"]["accounting_documents"]["Row"],
            Database["public"]["Tables"]["accounting_documents"]["ComputedFields"]
          >
        }
        Returns: string
      }
      accounting_document_download_error: {
        Args: { p_actor: string; p_id: string }
        Returns: string
      }
      accounting_document_file: {
        Args: { p_actor: string; p_id: string; p_purpose: string }
        Returns: Json
      }
      accounting_document_get: {
        Args: { p_actor: string; p_id: string }
        Returns: Json
      }
      accounting_document_history: {
        Args: {
          p_actor: string
          p_id: string
          p_limit: number
          p_offset: number
        }
        Returns: Json
      }
      accounting_document_hold_release: {
        Args: { p_actor: string; p_hold: string; p_reason: string }
        Returns: Json
      }
      accounting_document_hold_set: {
        Args: {
          p_actor: string
          p_id: string
          p_kind: string
          p_reason: string
        }
        Returns: Json
      }
      accounting_document_limit_save: {
        Args: { p_actor: string; p_max_mb: number }
        Returns: Json
      }
      accounting_document_link: {
        Args: {
          p_active: boolean
          p_actor: string
          p_doc: string
          p_kind: string
          p_month: string
          p_reason: string
          p_target: string
        }
        Returns: Json
      }
      accounting_document_link_apply: {
        Args: {
          p_actor: string
          p_doc: string
          p_id: string
          p_kind: string
          p_month: string
        }
        Returns: string
      }
      accounting_document_mark: {
        Args: {
          p_actor: string
          p_id: string
          p_reason: string
          p_state: string
        }
        Returns: Json
      }
      accounting_document_meta: { Args: { p_value: Json }; Returns: Json }
      accounting_document_recovery_note: {
        Args: { p_actor: string; p_id: string; p_result: Json }
        Returns: Json
      }
      accounting_document_replacement_apply: {
        Args: { p_doc: string }
        Returns: undefined
      }
      accounting_document_retention_apply: {
        Args: { p_doc: string; p_shorten: boolean }
        Returns: string
      }
      accounting_document_retention_calc: {
        Args: {
          d: Omit<
            Database["public"]["Tables"]["accounting_documents"]["Row"],
            Database["public"]["Tables"]["accounting_documents"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      accounting_document_retention_effective: {
        Args: {
          d: Omit<
            Database["public"]["Tables"]["accounting_documents"]["Row"],
            Database["public"]["Tables"]["accounting_documents"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      accounting_document_retention_list: {
        Args: { p_actor: string }
        Returns: Json
      }
      accounting_document_retention_save: {
        Args: {
          p_actor: string
          p_doc_type: string
          p_expected_version: number
          p_reason: string
          p_shorten: boolean
          p_value: Json
        }
        Returns: Json
      }
      accounting_document_row: {
        Args: {
          d: Omit<
            Database["public"]["Tables"]["accounting_documents"]["Row"],
            Database["public"]["Tables"]["accounting_documents"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      accounting_document_scan_claim: {
        Args: { p_actor: string; p_id: string; p_token: string }
        Returns: Json
      }
      accounting_document_scan_result: {
        Args: {
          p_actor: string
          p_detail: string
          p_engine: string
          p_id: string
          p_state: string
          p_token: string
        }
        Returns: Json
      }
      accounting_document_security: {
        Args: { p_scan: string; p_started: string; p_state: string }
        Returns: string
      }
      accounting_document_status: {
        Args: { p_key: string; p_sha: string; p_state: string }
        Returns: string
      }
      accounting_document_target_error: {
        Args: { p_actor: string; p_id: string; p_kind: string; p_month: string }
        Returns: string
      }
      accounting_document_target_view: {
        Args: { p_actor: string; p_id: string; p_kind: string; p_month: string }
        Returns: Json
      }
      accounting_document_ticket: {
        Args: { p_actor: string; p_hash: string; p_id: string }
        Returns: Json
      }
      accounting_document_ticket_use: {
        Args: { p_hash: string }
        Returns: Json
      }
      accounting_document_update: {
        Args: {
          p_actor: string
          p_expected_version: number
          p_id: string
          p_reason: string
          p_value: Json
        }
        Returns: Json
      }
      accounting_document_upload_assemble_claim: {
        Args: { p_actor: string; p_id: string }
        Returns: Json
      }
      accounting_document_upload_assembled: {
        Args: { p_actor: string; p_id: string }
        Returns: Json
      }
      accounting_document_upload_cancel_claim: {
        Args: { p_actor: string; p_confirmed: boolean; p_id: string }
        Returns: Json
      }
      accounting_document_upload_cancel_finish: {
        Args: { p_actor: string; p_id: string; p_result: string }
        Returns: Json
      }
      accounting_document_upload_session: {
        Args: {
          p_actor: string
          p_id: string
          p_part_count: number
          p_part_size: number
          p_upload_id: string
        }
        Returns: Json
      }
      accounting_document_visible: {
        Args: { p_actor: string; p_doc: string }
        Returns: boolean
      }
      accounting_documents_for_targets: {
        Args: { p_actor: string; p_targets: Json }
        Returns: Json
      }
      accounting_documents_list: {
        Args: {
          p_actor: string
          p_filter: Json
          p_limit: number
          p_offset: number
        }
        Returns: Json
      }
      accounting_expense_add: {
        Args: { p_actor: string; p_value: Json }
        Returns: Json
      }
      accounting_expense_correct: {
        Args: { p_actor: string; p_record: string; p_value: Json }
        Returns: Json
      }
      accounting_expense_normalize: {
        Args: { p_value: Json; p_zone: string }
        Returns: Json
      }
      accounting_expense_pay: {
        Args: { p_actor: string; p_record: string; p_value: Json }
        Returns: Json
      }
      accounting_expense_records: {
        Args: {
          p_actor: string
          p_before_at: string
          p_before_id: string
          p_filter: Json
          p_from: string
          p_limit: number
          p_to: string
        }
        Returns: Json
      }
      accounting_expenses_summary: {
        Args: {
          p_actor: string
          p_department: string
          p_from: string
          p_period: string
          p_to: string
        }
        Returns: Json
      }
      accounting_find_user: {
        Args: { p_actor: string; p_email: string }
        Returns: Json
      }
      accounting_history_import_step: {
        Args: {
          p_actor: string
          p_connection: string
          p_limit: number
          p_restart: boolean
        }
        Returns: Json
      }
      accounting_income_add: {
        Args: { p_actor: string; p_value: Json }
        Returns: Json
      }
      accounting_income_correct: {
        Args: { p_actor: string; p_record: string; p_value: Json }
        Returns: Json
      }
      accounting_income_normalize: {
        Args: { p_value: Json; p_zone: string }
        Returns: Json
      }
      accounting_income_records: {
        Args: {
          p_actor: string
          p_before_at: string
          p_before_id: string
          p_filter: Json
          p_from: string
          p_limit: number
          p_to: string
        }
        Returns: Json
      }
      accounting_income_summary: {
        Args: {
          p_actor: string
          p_from: string
          p_period: string
          p_to: string
        }
        Returns: Json
      }
      accounting_nature_class: { Args: { p_nature: string }; Returns: string }
      accounting_period_cells: {
        Args: {
          p_from: string
          p_natures: string[]
          p_to: string
          p_zone: string
        }
        Returns: {
          amount: number
          bucket: string
          category_id: string
          confirmed: boolean
          converted_count: number
          currency: string
          department_id: string
          nature: string
          records_count: number
          reporting_amount: number
          source_id: string
          tax_amount: number
          tax_count: number
          unknown_count: number
        }[]
      }
      accounting_period_range: {
        Args: { p_from: string; p_period: string; p_to: string }
        Returns: Json
      }
      accounting_perms: { Args: Record<PropertyKey, never>; Returns: string[] }
      accounting_process_claim: { Args: { p_key: string }; Returns: Json }
      accounting_process_finish: {
        Args: {
          p_code: string
          p_key: string
          p_result: string
          p_token: string
        }
        Returns: Json
      }
      accounting_process_json: {
        Args: {
          p: Omit<
            Database["public"]["Tables"]["accounting_processes"]["Row"],
            Database["public"]["Tables"]["accounting_processes"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      accounting_process_set: {
        Args: {
          p_actor: string
          p_enabled: boolean
          p_expected_version: number
          p_interval: number
          p_key: string
        }
        Returns: Json
      }
      accounting_process_tick: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      accounting_processes_read: { Args: { p_actor: string }; Returns: Json }
      accounting_provider_classify: {
        Args: { p_account: string; p_actor: string; p_value: Json }
        Returns: Json
      }
      accounting_provider_consolidate: {
        Args: { p_actor: string; p_engines: Json; p_month: string }
        Returns: Json
      }
      accounting_provider_requirement_set: {
        Args: { p_account: string; p_actor: string; p_statement: string }
        Returns: Json
      }
      accounting_provider_source: {
        Args: { p_account: string }
        Returns: string
      }
      accounting_provider_topups: {
        Args: {
          p_account: string
          p_actor: string
          p_before_at: string
          p_before_id: string
          p_from: string
          p_limit: number
          p_to: string
        }
        Returns: Json
      }
      accounting_provider_usage: {
        Args: {
          p_account: string
          p_engines: Json
          p_from: string
          p_to: string
        }
        Returns: {
          account_id: string
          estimated_ops: number
          ops_count: number
          other_ops: number
          reported_ops: number
          summaries: number
          summaries_count: number
          summaries_other: number
          unknown_ops: number
        }[]
      }
      accounting_reconciliation: {
        Args: {
          p_account: string
          p_actor: string
          p_engines: Json
          p_month: string
        }
        Returns: Json
      }
      accounting_record_add: {
        Args: { p_actor: string; p_value: Json }
        Returns: Json
      }
      accounting_record_conversion: {
        Args: { p_record: string }
        Returns: {
          conversion_id: string
          exchange_rate: number
          rate_date: string
          rate_source: string
          reporting_amount: number
          reporting_currency: string
        }[]
      }
      accounting_record_deadline: {
        Args: { p_record: string }
        Returns: string
      }
      accounting_record_in_force: { Args: { p_id: string }; Returns: boolean }
      accounting_record_paid: { Args: { p_id: string }; Returns: number }
      accounting_record_snapshot: { Args: { p_id: string }; Returns: Json }
      accounting_records_undocumented: {
        Args: { p_actor: string; p_from: string; p_to: string }
        Returns: Json
      }
      accounting_report_export_log: {
        Args: { p_actor: string; p_value: Json }
        Returns: Json
      }
      accounting_rights: { Args: { p_user: string }; Returns: Json }
      accounting_settings_save: {
        Args: { p_actor: string; p_expected_version: number; p_value: Json }
        Returns: Json
      }
      accounting_source_save: {
        Args: {
          p_actor: string
          p_expected_version: number
          p_id: string
          p_value: Json
        }
        Returns: Json
      }
      accounting_statement_confirm: {
        Args: {
          p_account: string
          p_actor: string
          p_month: string
          p_value: Json
        }
        Returns: Json
      }
      accounting_statement_in_force: {
        Args: { p_account: string; p_month: string }
        Returns: string
      }
      accounting_today: { Args: Record<PropertyKey, never>; Returns: string }
      accounting_totals_add: {
        Args: {
          p_rec: Omit<
            Database["public"]["Tables"]["accounting_records"]["Row"],
            Database["public"]["Tables"]["accounting_records"]["ComputedFields"]
          >
          p_sign: number
          p_zone: string
        }
        Returns: undefined
      }
      accounting_totals_apply: {
        Args: {
          p_rec: Omit<
            Database["public"]["Tables"]["accounting_records"]["Row"],
            Database["public"]["Tables"]["accounting_records"]["ComputedFields"]
          >
          p_zone: string
        }
        Returns: undefined
      }
      accounting_totals_convert: {
        Args: {
          p_amount: number
          p_rec: Omit<
            Database["public"]["Tables"]["accounting_records"]["Row"],
            Database["public"]["Tables"]["accounting_records"]["ComputedFields"]
          >
          p_sign: number
          p_zone: string
        }
        Returns: undefined
      }
      accounting_totals_prepare: {
        Args: { p_actor: string; p_limit: number }
        Returns: Json
      }
      activate_memory_book_storage: {
        Args: {
          _book_id: string
          _lease_token: string
          _retention_days: number
          _user_id: string
        }
        Returns: boolean
      }
      admin_activity_actions: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      admin_activity_detail: { Args: { _id: string }; Returns: Json }
      admin_activity_financial: {
        Args: { _action: string; _entity_type: string }
        Returns: boolean
      }
      admin_activity_page: {
        Args: {
          _action?: string
          _customer?: string
          _employee?: string
          _exclude?: boolean
          _from?: string
          _page?: number
          _prefixes?: string[]
          _to?: string
        }
        Returns: Json
      }
      admin_activity_redact: { Args: { _v: Json }; Returns: Json }
      admin_adjust_test_credits: {
        Args: { _amount: number; _reason?: string; _user_id: string }
        Returns: number
      }
      admin_award_reward_credits: {
        Args: {
          _actor: string
          _amount: number
          _operation_id: string
          _reason: string
          _user_id: string
        }
        Returns: Json
      }
      admin_catalog_background_usage: {
        Args: { _ids: string[] }
        Returns: Json
      }
      admin_catalog_bulk_patch: {
        Args: { _ids: string[]; _patch: Json }
        Returns: undefined
      }
      admin_catalog_page: {
        Args: { _filters?: Json; _kind: string; _page?: number }
        Returns: Json
      }
      admin_catalog_save_variant: {
        Args: {
          _auto: string[]
          _base: Json
          _designs: Json
          _id: string
          _junctions: Json
          _translations: Json
        }
        Returns: string
      }
      admin_catalog_statistics: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_catalog_taxonomy_write: {
        Args: {
          _id: string
          _kind: string
          _names: Json
          _new?: boolean
          _order?: string[]
          _patch: Json
        }
        Returns: string
      }
      admin_create_card_retention_plan: {
        Args: {
          _completed_hours: number
          _deleted_hours: number
          _offset?: number
        }
        Returns: Json
      }
      admin_extend_memory_book: {
        Args: {
          _actor: string
          _assets_verified: boolean
          _book: string
          _confirm: boolean
          _expected: string
          _period: string
          _reason: string
          _request: string
        }
        Returns: Json
      }
      admin_first_free_protection: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_list_credit_accounts: {
        Args: Record<PropertyKey, never>
        Returns: {
          bonus_balance: number
          display_name: string
          email: string
          purchased_balance: number
          total_balance: number
          user_id: string
        }[]
      }
      admin_list_test_accounts: {
        Args: Record<PropertyKey, never>
        Returns: {
          balance: number
          display_name: string
          email: string
          is_dev_test_account: boolean
          is_test: boolean
          user_id: string
        }[]
      }
      admin_live_order_details: {
        Args: { _key: string; _user: string }
        Returns: Json
      }
      admin_live_orders: {
        Args: {
          _email: string
          _id: string
          _limit: number
          _offset: number
          _stage: string
          _user: string
        }
        Returns: Json
      }
      admin_notifications_list: {
        Args: {
          p_channel: string
          p_from: string
          p_limit: number
          p_offset: number
          p_search: string
          p_status: string
          p_to: string
          p_type: string
        }
        Returns: Json
      }
      admin_notifications_stats: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      admin_protect_memory_book: {
        Args: {
          _approved: boolean
          _book: string
          _protected: boolean
          _reason: string
        }
        Returns: undefined
      }
      admin_purchased_credit_history: {
        Args: { _limit?: number; _user_id?: string }
        Returns: {
          amount: number
          balance_after: number
          balance_before: number
          created_at: string
          description: string
          email: string
          id: string
          order_id: string
          reference_id: string
          source: string
          status: string
          txn_type: Database["public"]["Enums"]["credit_txn_type"]
          user_id: string
        }[]
      }
      admin_pvg_project_details: { Args: { _project: string }; Returns: Json }
      admin_pvg_projects: {
        Args: {
          _email: string
          _id: string
          _limit: number
          _offset: number
          _stage: string
          _user: string
        }
        Returns: Json
      }
      admin_recover_create_card_mp4: {
        Args: {
          _action: string
          _actor: string
          _job_id: string
          _reason: string
        }
        Returns: string
      }
      admin_refund_create_card_music: {
        Args: { _actor: string; _job_id: string; _reason: string }
        Returns: Json
      }
      admin_reset_test_credits: { Args: { _user_id: string }; Returns: number }
      admin_resolve_pvg_video: {
        Args: { _action: string; _note?: string; _video_id: string }
        Returns: Json
      }
      admin_restore_first_free_greeting: {
        Args: { _reason: string; _user_id: string }
        Returns: boolean
      }
      admin_restore_pvg_project: {
        Args: { _actor: string; _project: string }
        Returns: Json
      }
      admin_resume_music_provider: {
        Args: { _provider: string }
        Returns: undefined
      }
      admin_save_catalog_delivery_mode: {
        Args: { _mode: string; _version: number }
        Returns: number
      }
      admin_save_catalog_public_group: {
        Args: {
          _active: boolean
          _id: string
          _members: string[]
          _names: Json
          _order: number
        }
        Returns: undefined
      }
      admin_save_first_free_protection: {
        Args: {
          _captcha_enabled: boolean
          _daily_limit: number
          _ip_limit: number
          _ip_window_minutes: number
          _reason: string
        }
        Returns: boolean
      }
      admin_save_first_free_protection_checked: {
        Args: {
          _actor: string
          _captcha_enabled: boolean
          _captcha_keys_ready: boolean
          _daily_limit: number
          _ip_block_minutes: number
          _ip_enabled: boolean
          _ip_limit: number
          _ip_source_ready: boolean
          _ip_window_minutes: number
          _reason: string
        }
        Returns: boolean
      }
      admin_save_live_retention: {
        Args: {
          _actor: string
          _confirm?: boolean
          _hours: number
          _kind: string
        }
        Returns: Json
      }
      admin_save_memory_book_offer: {
        Args: { _code: string; _credits: number; _enabled: boolean }
        Returns: undefined
      }
      admin_save_memory_book_recovery: {
        Args: {
          _confirmation: string
          _deletion: boolean
          _fee: number
          _paused: boolean
          _reason: string
          _reserve: boolean
          _restoration: boolean
          _version: number
        }
        Returns: undefined
      }
      admin_save_memory_book_retention: {
        Args: { _days: number }
        Returns: undefined
      }
      admin_save_memory_book_tariffs: {
        Args: { _prices: Json }
        Returns: undefined
      }
      admin_save_music_limits: { Args: { _limits: Json }; Returns: undefined }
      admin_save_music_tariffs: {
        Args: {
          _attempts: number
          _enabled: boolean
          _kind: string
          _price: number
          _seconds: number
        }
        Returns: undefined
      }
      admin_save_product_music_pricing: {
        Args: {
          _enabled: boolean
          _kind: string
          _price: number
          _product: string
          _repeat_price: number
          _seconds: number
        }
        Returns: undefined
      }
      admin_save_product_music_tariffs: {
        Args: {
          _attempts: number
          _enabled: boolean
          _kind: string
          _price: number
          _product: string
          _seconds: number
        }
        Returns: undefined
      }
      admin_save_product_retention: {
        Args: { _product: string; _values: Json }
        Returns: undefined
      }
      admin_save_product_tariffs: {
        Args: { _prices: Json; _product: string }
        Returns: undefined
      }
      admin_save_showcase_cleanup: {
        Args: { _actor: string; _enabled: boolean; _retention_days: number }
        Returns: Json
      }
      admin_search_create_card_orders: {
        Args: { _direction?: string; _offset?: number; _query?: string }
        Returns: Json
      }
      admin_set_card_mp4_submissions: {
        Args: { _enabled: boolean }
        Returns: undefined
      }
      admin_set_catalog_occasion_visibility: {
        Args: { _id: string; _visible: boolean }
        Returns: undefined
      }
      admin_set_dev_test_account: {
        Args: { _enabled: boolean; _user_id: string }
        Returns: boolean
      }
      admin_set_live_expiry: {
        Args: { _actor: string; _confirm?: boolean; _enabled: boolean }
        Returns: Json
      }
      admin_set_music_runtime_flag: {
        Args: {
          _actor: string
          _enabled: boolean
          _expected_updated_at: string
          _flag: string
        }
        Returns: undefined
      }
      admin_set_production_voice_model: {
        Args: { _model_id: string }
        Returns: boolean
      }
      admin_test_credit_history: {
        Args: { _limit?: number; _user_id?: string }
        Returns: {
          amount: number
          balance_after: number
          created_at: string
          description: string
          email: string
          id: string
          txn_type: Database["public"]["Enums"]["credit_txn_type"]
          user_id: string
        }[]
      }
      admin_trash_pvg_project: {
        Args: { _actor: string; _project: string }
        Returns: Json
      }
      admin_voice_model_stats: {
        Args: Record<PropertyKey, never>
        Returns: {
          avg_characters: number
          avg_cost_usd: number
          avg_credits: number
          avg_duration_seconds: number
          avg_generation_ms: number
          failed: number
          model_key: string
          provider: string
          succeeded: number
          total: number
          total_characters: number
          total_credits: number
        }[]
      }
      attach_independent_card: { Args: { _card: string }; Returns: undefined }
      begin_live_card_animation: {
        Args: {
          _card_id: string
          _duration: number
          _expected_price: number
          _fields: Json
          _regeneration: boolean
          _request_key: string
          _user_id: string
        }
        Returns: Json
      }
      begin_live_order_purge: {
        Args: { _early?: boolean; _id: string }
        Returns: boolean
      }
      begin_memory_book_restoration: {
        Args: {
          _book: string
          _confirm: boolean
          _fee: number
          _key: string
          _offer: string
          _storage: number
          _user: string
        }
        Returns: Json
      }
      begin_music_generation: {
        Args: {
          _expected_price: number
          _order_id: string
          _origin: string
          _providers: Json
          _request: Json
          _request_key: string
          _user_id: string
        }
        Returns: string
      }
      begin_product_music_generation: {
        Args: {
          _expected_price: number
          _order_id: string
          _product: string
          _providers: Json
          _request: Json
          _request_key: string
          _user_id: string
        }
        Returns: string
      }
      buy_card_attempt_pack: {
        Args: {
          _attempts_per_pack: number
          _first_pack_only: boolean
          _price: number
          _session_key: string
          _user_id: string
        }
        Returns: Json
      }
      buy_independent_card_package: {
        Args: {
          _attempts_per_pack: number
          _expected_packs: number
          _first_pack_only: boolean
          _price: number
          _session_key: string
          _user_id: string
        }
        Returns: Json
      }
      buy_live_card_attempt_pack: {
        Args: {
          _attempts_per_pack: number
          _price: number
          _session_key: string
          _user_id: string
        }
        Returns: Json
      }
      buy_memory_book_improve_pack: {
        Args: {
          _book_id: string
          _price: number
          _purchase_key: string
          _user_id: string
          _variants: number
        }
        Returns: Json
      }
      buy_pvg_scene_pack: {
        Args: { _price: number; _project_id: string; _user_id: string }
        Returns: Json
      }
      can_recover_cards: { Args: { _user_id: string }; Returns: boolean }
      cancel_generator_job: {
        Args: { p_id: string; p_owner: string }
        Returns: boolean
      }
      catalog_admin_missing: {
        Args: { _field?: string; _id: string; _lang?: string }
        Returns: boolean
      }
      catalog_admin_translation_state: {
        Args: { _id: string; _lang: string }
        Returns: number
      }
      catalog_claim_thumbnail: {
        Args: { _key: string; _source: string; _token: string }
        Returns: {
          completed_at: string | null
          locked_until: string
          object_key: string
          source_asset_id: string
          thumbnail_asset_id: string | null
          token: string
        }
        SetofOptions: {
          from: "*"
          to: "catalog_thumbnail_jobs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      catalog_delivery_permission: {
        Args: { _action: string; _card: string }
        Returns: Json
      }
      catalog_finish_thumbnail: {
        Args: { _asset: string; _source: string; _token: string }
        Returns: undefined
      }
      catalog_missing_thumbnails: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      catalog_public_slug: { Args: { _v: string }; Returns: string }
      catalog_public_taxonomy: { Args: { _admin?: boolean }; Returns: Json }
      catalog_reuse_thumbnail: {
        Args: { _asset: string; _source: string }
        Returns: undefined
      }
      catalog_template_attach: {
        Args: {
          _actor: string
          _h: number
          _id: string
          _name: string
          _path: string
          _role: string
          _size: number
          _type: string
          _w: number
        }
        Returns: undefined
      }
      catalog_template_delete: {
        Args: { _actor: string; _id: string }
        Returns: undefined
      }
      catalog_template_delivery_permission: {
        Args: { _action: string; _template: string }
        Returns: Json
      }
      catalog_template_page: {
        Args: { _page: number; _search: string; _status: string }
        Returns: Json
      }
      catalog_template_public_categories: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      catalog_template_save: {
        Args: { _actor: string; _id: string; _payload: Json }
        Returns: string
      }
      change_live_order_trash: {
        Args: {
          _actor: string
          _restore: boolean
          _session: string
          _user: string
        }
        Returns: Json
      }
      charge_live_card_animation: {
        Args: { _duration: number; _price: number; _user_id: string }
        Returns: Json
      }
      charge_live_card_animation_priced: {
        Args: {
          _duration: number
          _expected_price: number
          _regeneration: boolean
          _user_id: string
        }
        Returns: Json
      }
      charity_admin_collection_close: {
        Args: { p_actor: string; p_collection_id: string; p_reason: string }
        Returns: Json
      }
      charity_admin_collections: {
        Args: { p_actor: string; p_limit: number; p_offset: number }
        Returns: Json
      }
      charity_admin_donation_list: {
        Args: {
          p_actor: string
          p_filters: Json
          p_limit: number
          p_offset: number
        }
        Returns: Json
      }
      charity_admin_donations: {
        Args: { p_actor: string; p_before: string; p_limit: number }
        Returns: Json
      }
      charity_admin_illustration_set: {
        Args: {
          p_actor: string
          p_bucket: string
          p_expected_version: number
          p_path: string
        }
        Returns: Json
      }
      charity_admin_overview: { Args: { p_actor: string }; Returns: Json }
      charity_admin_report_action: {
        Args: {
          p_action: string
          p_actor: string
          p_expected_version: number
          p_id: string
        }
        Returns: Json
      }
      charity_admin_report_list: {
        Args: { p_actor: string; p_limit: number; p_offset: number }
        Returns: Json
      }
      charity_admin_report_save: {
        Args: {
          p_actor: string
          p_collections: string[]
          p_content: Json
          p_expected_version: number
          p_id: string
        }
        Returns: Json
      }
      charity_admin_reports: { Args: { p_actor: string }; Returns: Json }
      charity_admin_settings_save: {
        Args: { p_actor: string; p_expected_version: number; p_patch: Json }
        Returns: Json
      }
      charity_admin_stats: {
        Args: { p_actor: string; p_from: string; p_to: string }
        Returns: Json
      }
      charity_admin_transfer_confirm: {
        Args: {
          p_actor: string
          p_collection_id: string
          p_credits: number
          p_note: string
          p_report_id: string
          p_request_key: string
        }
        Returns: Json
      }
      charity_admin_transfer_correct: {
        Args: {
          p_actor: string
          p_confirmation_id: string
          p_confirmed: boolean
          p_reason: string
        }
        Returns: Json
      }
      charity_admin_unused_files: {
        Args: { p_actor: string; p_limit: number; p_offset: number }
        Returns: Json
      }
      charity_collection_open: { Args: { p_target: number }; Returns: string }
      charity_donate: {
        Args: { _credits: number; _donation_key: string; _user_id: string }
        Returns: Json
      }
      charity_file_claim_removal: {
        Args: { p_actor: string; p_file: string; p_token: string }
        Returns: Json
      }
      charity_file_finish_removal: {
        Args: {
          p_actor: string
          p_b2: string
          p_error: string
          p_operation: string
          p_r2: string
          p_token: string
          p_touched: boolean
        }
        Returns: string
      }
      charity_file_in_report_history: {
        Args: { p_path: string }
        Returns: boolean
      }
      charity_file_references: {
        Args: { p_path: string }
        Returns: {
          detail: string
          kind: string
          ref_id: string
        }[]
      }
      charity_my_donations: { Args: { _user_id: string }; Returns: Json }
      charity_public_report_page: {
        Args: { p_limit: number; p_offset: number }
        Returns: Json
      }
      charity_public_reports: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      charity_public_state: { Args: Record<PropertyKey, never>; Returns: Json }
      charity_report_ready: { Args: { p: Json }; Returns: boolean }
      charity_report_valid: { Args: { p: Json }; Returns: boolean }
      charity_valid_texts: {
        Args: { _max: number; _value: Json }
        Returns: boolean
      }
      checkpoint_music_operation: {
        Args: { _attempt?: Json; _id: string; _patch: Json; _token: string }
        Returns: boolean
      }
      claim_cleanup_operation: {
        Args: { _op: string; _seconds: number; _token: string }
        Returns: boolean
      }
      claim_create_card_mp4: {
        Args: { _id: string; _token: string }
        Returns: boolean
      }
      claim_first_free_card_atomic: {
        Args: {
          _customer_text?: string
          _language?: string
          _recipient_data?: Json
          _session_key: string
          _title?: string
          _user_id: string
        }
        Returns: Json
      }
      claim_first_free_card_checked: {
        Args: {
          _customer_text?: string
          _ip?: string
          _language?: string
          _recipient_data?: Json
          _session_key: string
          _title?: string
          _user_id: string
        }
        Returns: Json
      }
      claim_first_free_greeting: {
        Args: {
          _configuration?: Json
          _customer_text?: string
          _language?: string
          _product_type: string
          _recipient_data?: Json
          _title?: string
        }
        Returns: {
          order_id: string
          order_number: string
          used_at: string
        }[]
      }
      claim_generator_capacity: {
        Args: {
          p_key: string
          p_key_limit: number
          p_provider: string
          p_provider_keys: string[]
          p_provider_limit: number
          p_ttl_seconds?: number
        }
        Returns: string
      }
      claim_generator_job: {
        Args: { p_id: string; p_lease_seconds?: number }
        Returns: Json
      }
      claim_generator_jobs: {
        Args: { p_lease_seconds?: number; p_per_function?: number }
        Returns: Json
      }
      claim_live_card_reconcile: { Args: { _id: string }; Returns: boolean }
      claim_memory_book_backup: {
        Args: {
          _key: string
          _manual?: boolean
          _provider: string
          _token: string
        }
        Returns: {
          attempts: number
          backup_auto_retry: boolean
          backup_diagnostics: Json | null
          backup_history: NonNullable<Json>
          backup_lease_token: string | null
          backup_lease_until: string | null
          backup_retry_count: number
          backup_stage: string | null
          checksum: string | null
          content_type: string | null
          created_at: string
          id: string
          last_backup_at: string | null
          last_error: string | null
          object_key: string
          product: string | null
          project_id: string | null
          provider: string
          retry_after: string | null
          role: string
          size_bytes: number | null
          status: string
          transfer_state: Json | null
          updated_at: string
          user_id: string | null
          verified_at: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "storage_placements"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      claim_memory_book_expiration_delete: {
        Args: { _book: string; _token: string }
        Returns: Json
      }
      claim_memory_book_generation: {
        Args: { _book_id: string; _stage: string; _user_id: string }
        Returns: Json
      }
      claim_memory_book_music: {
        Args: {
          _book_id: string
          _claim_key: string
          _included?: number
          _price: number
          _user_id: string
        }
        Returns: Json
      }
      claim_memory_book_page_improvement: {
        Args: {
          _book_id: string
          _claim_key: string
          _page_index: number
          _price: number
          _user_id: string
        }
        Returns: Json
      }
      claim_music_operation: {
        Args: { _id: string; _token: string }
        Returns: boolean
      }
      claim_music_queue: { Args: { _token: string }; Returns: boolean }
      claim_pvg_scene_attempt: {
        Args: {
          _attempts_per_pack: number
          _included: number
          _project_id: string
          _prompt: string
          _user_id: string
          _variation_index: number
        }
        Returns: Json
      }
      claim_pvg_video_reconcile: {
        Args: { _token: string; _video_id: string }
        Returns: boolean
      }
      claim_pvg_video_submission: {
        Args: { _video_id: string }
        Returns: boolean
      }
      cleanup_object_present: {
        Args: { _bucket: string; _key: string }
        Returns: boolean
      }
      cleanup_object_reference_count: {
        Args: {
          _bucket: string
          _entity_id: string
          _entity_type: string
          _key: string
        }
        Returns: number
      }
      clear_generator_job_contact: {
        Args: { p_id: string; p_token: string }
        Returns: boolean
      }
      complete_create_card_delivery: {
        Args: {
          _card_id: string
          _channel: string
          _format: string
          _hours: number
          _job_id: string
          _order_id: string
          _user_id: string
        }
        Returns: string
      }
      confirm_credit_purchase: {
        Args: {
          _order_id: string
          _provider?: string
          _provider_reference?: string
        }
        Returns: Json
      }
      confirm_live_order_delivery: {
        Args: { _animation: string; _channel: string; _user: string }
        Returns: Json
      }
      consume_card_attempt: {
        Args: {
          _attempts_per_pack: number
          _card_id: string
          _free_attempts: number
          _session_key: string
          _user_id: string
        }
        Returns: Json
      }
      consume_live_card_attempt: {
        Args: {
          _attempts_per_pack: number
          _session_key: string
          _user_id: string
        }
        Returns: Json
      }
      content_marking_admin_backlog_limits: {
        Args: {
          p_admin: string
          p_batch_max: number
          p_concurrency: number
          p_cost_limit: number
        }
        Returns: Json
      }
      content_marking_admin_catalog_link: {
        Args: {
          p_admin: string
          p_asset: string
          p_kind: string
          p_proof: string
          p_sha256: string
          p_source: string
        }
        Returns: Json
      }
      content_marking_admin_config_save: {
        Args: {
          p_admin: string
          p_expected_version: number
          p_rule_version: string
          p_section: string
          p_value: Json
        }
        Returns: Json
      }
      content_marking_admin_engines: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      content_marking_admin_expenses: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      content_marking_admin_infra_save: {
        Args: {
          p_admin: string
          p_error: string
          p_report: Json
          p_result: string
        }
        Returns: Json
      }
      content_marking_admin_job_retry: {
        Args: { p_admin: string; p_job_id: string }
        Returns: Json
      }
      content_marking_admin_marks: {
        Args: { p_verification: Json }
        Returns: Json
      }
      content_marking_admin_monitor: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      content_marking_admin_review_clear: {
        Args: { p_admin: string; p_record_id: string }
        Returns: Json
      }
      content_marking_admin_stats: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      content_marking_admin_warning_ack: {
        Args: { p_admin: string; p_warning_id: string }
        Returns: Json
      }
      content_marking_backlog_approve: {
        Args: {
          p_admin: string
          p_concurrency: number
          p_cost_limit: number
          p_enqueued_before: string
          p_limit: number
          p_note: string
          p_product: string
        }
        Returns: Json
      }
      content_marking_backlog_set_paused: {
        Args: {
          p_admin: string
          p_batch_id: string
          p_paused: boolean
          p_reason: string
        }
        Returns: Json
      }
      content_marking_backlog_summary: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      content_marking_catalog_candidates: {
        Args: { p_limit: number }
        Returns: Json
      }
      content_marking_claim: {
        Args: { p_lease_seconds: number; p_record_id: string }
        Returns: string
      }
      content_marking_content_time: {
        Args: { p_content_ref: string; p_created_at: string; p_product: string }
        Returns: Record<string, unknown>
      }
      content_marking_decide: {
        Args: {
          p_credentials: string
          p_expected_version: number
          p_outcome: string
          p_output_ref: string
          p_provenance_id: string
          p_reasons: string[]
          p_rule_version: string
          p_visible: string
          p_watermark: string
        }
        Returns: Json
      }
      content_marking_estimates: {
        Args: Record<PropertyKey, never>
        Returns: {
          amount: number
          currency: string
          engine: string
          record_id: string
        }[]
      }
      content_marking_expense_warnings_refresh: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      content_marking_finish: {
        Args: {
          p_failure: string
          p_ok: boolean
          p_record_id: string
          p_token: string
          p_verification: Json
        }
        Returns: string
      }
      content_marking_job_claim: {
        Args: { p_lease_seconds: number; p_limit: number }
        Returns: {
          attempts: number
          backlog_batch_id: string | null
          bucket: string
          content_created_at: string | null
          content_ref: string
          content_time_source: string | null
          created_at: string
          enqueued_at: string
          finished_at: string | null
          history: NonNullable<Json>
          id: string
          last_error: string | null
          lease_expires_at: string | null
          lease_token: string | null
          max_attempts: number
          next_attempt_at: string
          outcome: string | null
          paid_allowed: boolean
          path: string
          product: string
          project_id: string | null
          requested_at: string | null
          status: string
          updated_at: string
          usage: string
          user_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "content_marking_jobs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      content_marking_job_enqueue:
        | {
            Args: {
              p_bucket: string
              p_content_ref: string
              p_fresh: boolean
              p_path: string
              p_product: string
              p_project: string
              p_user: string
            }
            Returns: string
          }
        | {
            Args: {
              p_bucket: string
              p_content_ref: string
              p_fresh: boolean
              p_path: string
              p_product: string
              p_project: string
              p_requested: boolean
              p_usage: string
              p_user: string
            }
            Returns: string
          }
        | {
            Args: {
              p_bucket: string
              p_content_ref: string
              p_created_at: string
              p_fresh: boolean
              p_path: string
              p_product: string
              p_project: string
              p_requested: boolean
              p_usage: string
              p_user: string
            }
            Returns: string
          }
      content_marking_job_finish:
        | {
            Args: {
              p_job_id: string
              p_note: string
              p_outcome: string
              p_retry_seconds: number
              p_token: string
            }
            Returns: string
          }
        | {
            Args: {
              p_cost: number
              p_currency: string
              p_job_id: string
              p_note: string
              p_outcome: string
              p_retry_seconds: number
              p_token: string
            }
            Returns: string
          }
      content_marking_job_requeue: {
        Args: { p_job_id: string }
        Returns: boolean
      }
      content_marking_reopen: {
        Args: { p_record_id: string }
        Returns: boolean
      }
      content_marking_report: {
        Args: {
          p_cost: number
          p_currency: string
          p_duration_ms: number
          p_processing: Json
          p_record_id: string
          p_token: string
        }
        Returns: boolean
      }
      content_marking_set_output: {
        Args: {
          p_bucket: string
          p_path: string
          p_record_id: string
          p_sha256: string
          p_size: number
          p_token: string
        }
        Returns: boolean
      }
      content_marking_try_timestamp: {
        Args: { p_value: string }
        Returns: string
      }
      content_provenance_apply: {
        Args: {
          p_content_ref: string
          p_detail: Json
          p_expected_version: number
          p_generator: string
          p_kind: string
          p_media: string
          p_operation_key: string
          p_order: string
          p_origin: string
          p_product: string
          p_project: string
          p_provider: string
          p_sources: string[]
          p_uncertain: boolean
          p_user: string
        }
        Returns: Json
      }
      content_provenance_failure_note: {
        Args: {
          p_content_ref: string
          p_error: string
          p_input: Json
          p_kind: string
          p_operation_key: string
          p_product: string
        }
        Returns: string
      }
      content_release_check:
        | {
            Args: {
              p_content_ref: string
              p_output_ref: string
              p_product: string
              p_rule_version: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_content_ref: string
              p_created_at: string
              p_output_ref: string
              p_product: string
              p_rule_version: string
            }
            Returns: Json
          }
      credit_txn_total: { Args: { _id: string }; Returns: number }
      credit_wallet_refund_charge: {
        Args: {
          _charge_id: string
          _description: string
          _metadata: Json
          _reference_id?: string
          _source: string
        }
        Returns: string
      }
      credit_wallet_spend: {
        Args: {
          _amount: number
          _description: string
          _metadata: Json
          _reference_id?: string
          _source?: string
          _user_id: string
        }
        Returns: string
      }
      detect_generator_incidents: {
        Args: { p_force?: boolean; p_limit?: number }
        Returns: Json
      }
      dispatch_memory_book_backups: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      dispatch_memory_book_cleanups: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      enqueue_generator_job: {
        Args: {
          p_attempt_key: string
          p_function: string
          p_input: Json
          p_owner: string
          p_product: string
          p_resumable: boolean
          p_subject: string
          p_wait_seconds: number
        }
        Returns: Json
      }
      enter_memory_book_reserve: { Args: { _book: string }; Returns: Json }
      extend_memory_book_storage: {
        Args: {
          _book_id: string
          _days: number
          _extend_key: string
          _price: number
          _user_id: string
        }
        Returns: Json
      }
      finish_create_card_photo: {
        Args: { _id: string; _ready: boolean; _user: string }
        Returns: undefined
      }
      finish_generator_job: {
        Args: {
          p_code: string
          p_id: string
          p_result: Json
          p_status: string
          p_token: string
        }
        Returns: boolean
      }
      finish_live_card_photo: {
        Args: { _id: string; _ready: boolean; _user: string }
        Returns: undefined
      }
      finish_live_order_purge: { Args: { _id: string }; Returns: undefined }
      finish_memory_book_expiration_delete: {
        Args: { _book: string; _token: string }
        Returns: boolean
      }
      finish_memory_book_restoration: {
        Args: { _operation: string; _verified: boolean }
        Returns: Json
      }
      first_free_email_hash: { Args: { _user_id: string }; Returns: string }
      freeze_card_draft_backup: { Args: { _key: string }; Returns: boolean }
      freeze_catalog_template_backup: {
        Args: { _key: string }
        Returns: boolean
      }
      freeze_create_card_order_backup: {
        Args: { _key: string }
        Returns: boolean
      }
      freeze_live_order_backup: { Args: { _key: string }; Returns: boolean }
      freeze_live_order_music_backup: {
        Args: { _key: string }
        Returns: boolean
      }
      generator_active_jobs: {
        Args: { p_keys: string[] }
        Returns: {
          generator_key: string
          job_key: string
        }[]
      }
      generator_async_jobs: {
        Args: { p_keys: string[] }
        Returns: {
          active: number
          generator_key: string
        }[]
      }
      generator_capacity_usage: {
        Args: { p_keys: string[] }
        Returns: {
          active: number
          busy_until: string
          generator_key: string
        }[]
      }
      generator_open_jobs: { Args: { p_key: string }; Returns: number }
      generator_queue_claim: {
        Args: {
          p_function: string
          p_job_key: string
          p_key: string
          p_key_limit: number
          p_provider: string
          p_provider_keys: string[]
          p_provider_limit: number
          p_ticket: string
          p_ttl_seconds?: number
        }
        Returns: Json
      }
      generator_queue_depth: {
        Args: { p_keys: string[] }
        Returns: {
          generator_key: string
          waiting: number
        }[]
      }
      generator_restricted: {
        Args: { p_key: string; p_provider: string }
        Returns: boolean
      }
      generator_review_interval: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      generator_tracked_attempts: {
        Args: { p_before: string; p_ids: string[] }
        Returns: {
          external_id: string
          function_id: string
          generator_key: string
          job_key: string
          nature: string
          order_ref: string
          outcome: string
          output_stored: boolean
          product: string
          refunded: boolean
          review_required: boolean
          source: string
          source_id: string
          source_status: string
          status_at: string
          submitted_at: string
        }[]
      }
      generator_wait_seconds: { Args: { p_function: string }; Returns: number }
      generator_wait_seconds_valid: { Args: { p: Json }; Returns: boolean }
      get_first_free_greeting_status: {
        Args: { _user_id?: string }
        Returns: {
          first_free_greeting_order_id: string
          first_free_greeting_product_type: string
          first_free_greeting_used: boolean
          first_free_greeting_used_at: string
          user_id: string
        }[]
      }
      gift_card_claim_design_removal: {
        Args: { _actor: string; _design: string; _token: string }
        Returns: Json
      }
      gift_card_finish_design_removal: {
        Args: {
          _actor: string
          _b2: string
          _error: string
          _operation: string
          _r2: string
          _token: string
          _touched: boolean
        }
        Returns: string
      }
      gift_card_prepare_share: {
        Args: {
          _gift_id: string
          _language: string
          _nonce: string
          _revision: number
          _token_hash: string
          _user_id: string
        }
        Returns: Json
      }
      gift_card_purchase: {
        Args: {
          _amount: number
          _design_id: string
          _editor: Json
          _font: string
          _greeting: string
          _purchase_key: string
          _user_id: string
        }
        Returns: Json
      }
      gift_card_redeem: {
        Args: { _token_hash: string; _user_id: string }
        Returns: Json
      }
      gift_card_save_customization: {
        Args: {
          _confirm: boolean
          _design_id: string
          _editor: Json
          _font: string
          _gift_id: string
          _greeting: string
          _revision: number
          _user_id: string
        }
        Returns: Json
      }
      gift_card_set_default_design: {
        Args: { _design: string }
        Returns: string
      }
      greeting_calendar_access_admin_stats: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      greeting_calendar_access_grant: {
        Args: {
          _by: string
          _key: string
          _quoted_months: number
          _quoted_price: number
          _user: string
        }
        Returns: Json
      }
      greeting_calendar_access_note_failure: {
        Args: {
          _by: string
          _key: string
          _kind: string
          _months: number
          _price: number
          _reason: string
          _user: string
          _version: number
        }
        Returns: undefined
      }
      greeting_calendar_access_renew_due: {
        Args: { _limit: number; _user?: string }
        Returns: number
      }
      greeting_calendar_access_save_terms: {
        Args: { _months: number; _price: number }
        Returns: Json
      }
      greeting_calendar_access_set_auto_renew: {
        Args: {
          _enabled: boolean
          _quoted_months: number
          _quoted_price: number
          _user: string
        }
        Returns: Json
      }
      greeting_calendar_access_state: { Args: { _user: string }; Returns: Json }
      greeting_calendar_ack_occurrence: {
        Args: { _occ: string; _user?: string; _via: string }
        Returns: string
      }
      greeting_calendar_acknowledge_event: {
        Args: { _event_id: string }
        Returns: string
      }
      greeting_calendar_admin_customer: {
        Args: { _user: string }
        Returns: Json
      }
      greeting_calendar_admin_monitor: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      greeting_calendar_admin_stats: {
        Args: { _from: string; _to: string }
        Returns: Json
      }
      greeting_calendar_claim: {
        Args: { _limit: number; _worker: string }
        Returns: Json
      }
      greeting_calendar_close_occurrence: {
        Args: { _occ: string; _reason: string; _status: string }
        Returns: undefined
      }
      greeting_calendar_complete: {
        Args: {
          _error: string
          _error_kind: string
          _id: string
          _lease: string
          _message_id: string
          _outcome: string
          _provider: string
        }
        Returns: string
      }
      greeting_calendar_confirm_send: {
        Args: { _id: string; _lease: string }
        Returns: boolean
      }
      greeting_calendar_history_cleanup: {
        Args: { _limit?: number }
        Returns: number
      }
      greeting_calendar_next_reminder: {
        Args: { _annual: boolean; _date: string; _time: string; _tz: string }
        Returns: string
      }
      greeting_calendar_note_incident: {
        Args: { _detail: Json; _kind: string; _severity: string }
        Returns: undefined
      }
      greeting_calendar_occurrence_after: {
        Args: {
          _after: string
          _annual: boolean
          _date: string
          _time: string
          _tz: string
        }
        Returns: string
      }
      greeting_calendar_record_delivery: {
        Args: { _message_id: string; _provider: string; _status: string }
        Returns: boolean
      }
      greeting_calendar_reminder_monitor: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      greeting_calendar_reminders_allowed: {
        Args: { _user_id: string }
        Returns: boolean
      }
      greeting_calendar_run_result: {
        Args: { _error: string; _ok: boolean; _stats: Json }
        Returns: undefined
      }
      greeting_calendar_save_settings: {
        Args: { _settings: Json; _version: number }
        Returns: Json
      }
      greeting_calendar_tick: { Args: { _worker?: string }; Returns: Json }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      hold_generator_queue_ticket: {
        Args: { p_seconds: number; p_ticket: string }
        Returns: boolean
      }
      is_admin: { Args: { _user_id: string }; Returns: boolean }
      is_client_write: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_editor_or_above: { Args: { _user_id: string }; Returns: boolean }
      is_first_free_eligible_product: {
        Args: { _product_type: string }
        Returns: boolean
      }
      is_full_admin: { Args: { _user_id: string }; Returns: boolean }
      is_super_admin: { Args: { _user_id: string }; Returns: boolean }
      lapse_generator_restrictions: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      leave_generator_queue: { Args: { p_ticket: string }; Returns: undefined }
      leave_generator_queue_job: {
        Args: { p_job_key: string }
        Returns: undefined
      }
      list_customer_card_allowances: {
        Args: { _offset?: number }
        Returns: {
          attempts_used: number
          card_id: string
          extra_packs: number
          paid_attempts: number
          paid_credits: number
          session_key: string
        }[]
      }
      list_customer_greeting_cards: {
        Args: { _offset?: number; _status?: string }
        Returns: {
          attempt_session_key: string | null
          card_kind: string
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          delivered_at: string | null
          delivered_final_storage_bucket: string | null
          delivered_final_storage_path: string | null
          delivered_media_type: string
          file_size: number | null
          final_storage_bucket: string | null
          final_storage_path: string | null
          generation_package_id: string | null
          greeting_mode: string
          greeting_text: string
          id: string
          is_favorite: boolean
          is_shared: boolean
          keywords: string[]
          language: string
          last_viewed_at: string | null
          permanently_deleted_at: string | null
          prompt: string
          purge_after: string | null
          recovered_at: string | null
          recovered_by: string | null
          reference_photo_ids: string[] | null
          reference_session_key: string | null
          retention_started_at: string | null
          scheduled_send_at: string | null
          share_slug: string | null
          source_card_id: string | null
          status: string
          storage_bucket: string
          storage_path: string
          storage_routing: string | null
          text_design: NonNullable<Json>
          title: string | null
          updated_at: string
          user_id: string
          view_count: number
        }[]
        SetofOptions: {
          from: "*"
          to: "user_greeting_cards"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      list_due_card_order_media: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      list_due_live_order_music: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      live_music_retention_state: {
        Args: { _order: string; _user: string }
        Returns: Json
      }
      live_order_blocked: { Args: { _id: string }; Returns: boolean }
      live_order_deadline: { Args: { _id: string }; Returns: string }
      live_order_file_date: {
        Args: {
          _field: string
          _legacy: string
          _session: string
          _user: string
        }
        Returns: string
      }
      live_retention_hours: { Args: { _kind: string }; Returns: number }
      live_staff_may: {
        Args: { _permission: string; _user: string }
        Returns: boolean
      }
      mark_generator_job_contacted: {
        Args: {
          p_generator: string
          p_id: string
          p_lease_seconds?: number
          p_token: string
        }
        Returns: boolean
      }
      memory_book_effective_expiration: {
        Args: { _book: string }
        Returns: string
      }
      memory_book_improve_allowance: {
        Args: { _package_code: string }
        Returns: number
      }
      memory_book_lifecycle_access: { Args: { _book: string }; Returns: Json }
      memory_book_recovery_dependencies: {
        Args: { _book: string; _key: string }
        Returns: number
      }
      memory_book_renewal_notice: {
        Args: {
          _book: string
          _extra?: Json
          _key: string
          _kind: string
          _user: string
        }
        Returns: undefined
      }
      memory_book_storage_reminders: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      music_order_state: {
        Args: { _order: string; _product: string; _user: string }
        Returns: Json
      }
      music_queue_dispatch_plan: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      note_generator_cooldown: {
        Args: { p_key: string; p_reason: string; p_seconds: number }
        Returns: undefined
      }
      note_generator_outcome: {
        Args: {
          p_detail: string
          p_function: string
          p_job_key: string
          p_key: string
          p_kind: string
          p_provider: string
          p_scope: string
        }
        Returns: Json
      }
      open_card_allowances: {
        Args: Record<PropertyKey, never>
        Returns: {
          attempts_used: number
          card_id: string
          extra_packs: number
          paid_attempts: number
          paid_credits: number
          session_key: string
        }[]
      }
      open_generator_incident: {
        Args: {
          p_function: string
          p_key: string
          p_kind: string
          p_provider: string
        }
        Returns: string
      }
      park_image_attempt: {
        Args: { _claim_token: string; _id: string; _user_id: string }
        Returns: boolean
      }
      prepare_create_card_mp4: {
        Args: { _card_id: string; _order_id: string; _user_id: string }
        Returns: string
      }
      product_tariff: {
        Args: { _key: string; _product: string }
        Returns: number
      }
      provider_finance_account_save: {
        Args: {
          p_actor: string
          p_expected_version: number
          p_id: string
          p_part: string
          p_value: Json
        }
        Returns: Json
      }
      provider_finance_adjustment_record: {
        Args: {
          p_account: string
          p_actor: string
          p_amount: number
          p_effective_at: string
          p_reason: string
        }
        Returns: Json
      }
      provider_finance_balance_confirm: {
        Args: {
          p_account: string
          p_actor: string
          p_amount: number
          p_note: string
          p_observed_at: string
        }
        Returns: Json
      }
      provider_finance_calculated: { Args: { p_engines: Json }; Returns: Json }
      provider_finance_can: {
        Args: { p_need: string; p_user: string }
        Returns: boolean
      }
      provider_finance_connection_save: {
        Args: {
          p_actor: string
          p_adapter_key: string
          p_expected_version: number
          p_id: string
          p_receives: boolean
        }
        Returns: Json
      }
      provider_finance_entry_cancel: {
        Args: {
          p_actor: string
          p_id: string
          p_kind: string
          p_reason: string
        }
        Returns: Json
      }
      provider_finance_expense_recording_since: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      provider_finance_expenses: {
        Args: { p_engines: Json; p_from: string; p_to: string }
        Returns: Json
      }
      provider_finance_key: { Args: { p: string }; Returns: string }
      provider_finance_operation_accounts: {
        Args: Record<PropertyKey, never>
        Returns: {
          account_id: string
          provider_key: string
        }[]
      }
      provider_finance_operation_costs: {
        Args: { p_engines: Json; p_from: string; p_to: string }
        Returns: {
          amount: number
          at: string
          basis: string
          currency: string
          product: string
          provider_key: string
          quantity: number
          service: string
          source: string
          unit: string
        }[]
      }
      provider_finance_operation_note: { Args: { p: Json }; Returns: boolean }
      provider_finance_overview: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      provider_finance_storage_usage: {
        Args: { p_provider: string }
        Returns: Json
      }
      provider_finance_summary_record: {
        Args: {
          p_account: string
          p_actor: string
          p_amount: number
          p_currency: string
          p_from: string
          p_note: string
          p_reference: string
          p_to: string
        }
        Returns: Json
      }
      provider_finance_sync_claim: {
        Args: { p_account: string; p_trigger: string }
        Returns: Json
      }
      provider_finance_sync_finish: {
        Args: {
          p_account: string
          p_error: string
          p_ok: boolean
          p_readings: Json
          p_summaries: Json
          p_token: string
        }
        Returns: Json
      }
      provider_finance_sync_set: {
        Args: {
          p_actor: string
          p_enabled: boolean
          p_expected_version: number
          p_id: string
        }
        Returns: Json
      }
      provider_finance_topup_record: {
        Args: {
          p_account: string
          p_actor: string
          p_amount: number
          p_currency: string
          p_note: string
          p_occurred_at: string
          p_receipt_ref: string
          p_transaction_ref: string
        }
        Returns: Json
      }
      provider_finance_warning_apply: {
        Args: {
          p_account: string
          p_evidence_at: string
          p_kind: string
          p_level: string
          p_reliable: boolean
          p_snapshot: Json
        }
        Returns: undefined
      }
      provider_finance_warning_notify: {
        Args: { p_level: string; p_warning: string }
        Returns: undefined
      }
      provider_finance_warnings_evaluate: {
        Args: { p_engines: Json }
        Returns: Json
      }
      public_catalog_page: {
        Args: {
          _after: Json
          _category: string
          _lang: string
          _limit: number
          _query: string
        }
        Returns: Json
      }
      publish_music_operation_draft: {
        Args: {
          _actor: string
          _category: string
          _draft_id: string
          _rights: boolean
          _title: string
        }
        Returns: string
      }
      purchase_memory_book_extra_leaf: {
        Args: {
          _book_id: string
          _kind: string
          _price: number
          _purchase_key: string
          _user_id: string
        }
        Returns: Json
      }
      purchase_memory_book_generations: {
        Args: {
          _book_id: string
          _generations: number
          _price: number
          _purchase_key: string
          _stage: string
          _user_id: string
        }
        Returns: Json
      }
      purchase_memory_book_package: {
        Args: {
          _leaves: number
          _package_code: string
          _pages: number
          _price: number
          _purchase_key: string
          _user_id: string
          _videos: number
        }
        Returns: Json
      }
      purchase_memory_book_storage: {
        Args: {
          _assets_verified: boolean
          _book_id: string
          _expected_price: number
          _offer_code: string
          _purchase_key: string
          _user_id: string
        }
        Returns: Json
      }
      purchase_pvg_final_video: {
        Args: {
          _expected_price?: number
          _previous_video_id: string
          _project_id: string
          _snapshot: Json
          _user_id: string
        }
        Returns: Json
      }
      pvg_begin_download: {
        Args: {
          _now?: string
          _project_id: string
          _user_id: string
          _video_id: string
        }
        Returns: Json
      }
      pvg_deleted_retention_days: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      pvg_final_price: {
        Args: { _another: boolean; _seconds: number }
        Returns: number
      }
      pvg_generation_busy: { Args: { _project: string }; Returns: string }
      pvg_orphan_listening_files: {
        Args: { p_limit?: number }
        Returns: {
          attempt_id: string
          created_at: string
          owner_id: string
          path: string
        }[]
      }
      pvg_permanent_delete_check: { Args: { _project: string }; Returns: Json }
      pvg_recovery_state: {
        Args: { _now?: string; _project: string }
        Returns: Json
      }
      pvg_recovery_states: { Args: { _projects: string[] }; Returns: Json }
      read_memory_book_notice: { Args: { _id: string }; Returns: undefined }
      reconcile_generator_capacity: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      record_first_free_captcha_pass: {
        Args: { _token_hash: string; _user_id: string }
        Returns: boolean
      }
      record_memory_book_renewal_failure: {
        Args: { _book: string; _cycle: string; _version: string }
        Returns: undefined
      }
      record_music_rate_limit: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      recover_generator_jobs: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      refund_live_card_animation: {
        Args: { _price: number; _reason: string; _user_id: string }
        Returns: number
      }
      refund_live_card_charge: {
        Args: { _charge_id: string; _reason: string; _user_id: string }
        Returns: Json
      }
      refund_music_operation: { Args: { _id: string }; Returns: undefined }
      refund_pvg_video_credits: {
        Args: { _reason: string; _video_id: string }
        Returns: number
      }
      release_first_free_greeting: {
        Args: { _order_id: string }
        Returns: boolean
      }
      release_generator_capacity: {
        Args: { p_lease: string }
        Returns: undefined
      }
      release_memory_book_generation: {
        Args: { _book_id: string; _stage: string; _user_id: string }
        Returns: Json
      }
      release_memory_book_music: {
        Args: { _book_id: string; _claim_key: string; _user_id: string }
        Returns: Json
      }
      release_memory_book_page_improvement: {
        Args: { _book_id: string; _claim_key: string; _user_id: string }
        Returns: Json
      }
      release_unused_card_free_attempt: {
        Args: { _session_key: string; _user_id: string }
        Returns: boolean
      }
      renew_generator_capacity: {
        Args: { p_lease: string; p_ttl_seconds?: number }
        Returns: boolean
      }
      renew_generator_job: {
        Args: { p_id: string; p_lease_seconds?: number; p_token: string }
        Returns: boolean
      }
      renew_memory_book_storage: {
        Args: {
          _assets_verified: boolean
          _book: string
          _cycle: string
          _version: string
        }
        Returns: Json
      }
      reserve_create_card_photo: {
        Args: {
          _faces: number
          _id: string
          _max_faces: number
          _max_photos: number
          _session: string
          _user: string
        }
        Returns: string
      }
      reserve_create_card_png: {
        Args: { _card_id: string; _order_id: string; _user_id: string }
        Returns: Json
      }
      reserve_image_attempt: {
        Args: {
          _input_hash: string
          _product: string
          _request_id: string
          _session_key: string
          _user_id: string
        }
        Returns: Json
      }
      reserve_live_card_photo: {
        Args: {
          _faces: number
          _id: string
          _max_faces: number
          _max_photos: number
          _session: string
          _user: string
        }
        Returns: string
      }
      reserve_live_order_write: {
        Args: { _session: string; _user: string }
        Returns: undefined
      }
      reserve_music_provider: {
        Args: { _id: string; _provider: string; _token: string }
        Returns: boolean
      }
      restore_generator: {
        Args: { p_actor: string; p_reason: string; p_restriction: string }
        Returns: boolean
      }
      restore_legacy_live_media: {
        Args: { _actor: string; _id: string; _kind: string }
        Returns: undefined
      }
      restrict_generator: {
        Args: {
          p_actor: string
          p_incident: string
          p_reason: string
          p_scope: string
          p_target: string
        }
        Returns: string
      }
      retire_card_drafts: {
        Args: { _actor: string; _ids: string[] }
        Returns: number
      }
      retry_live_card_animation_charge: {
        Args: { _animation_id: string; _request_key: string; _user_id: string }
        Returns: Json
      }
      save_create_card_music_brief: {
        Args: {
          _brief: Json
          _kind: string
          _order_id: string
          _user_id: string
        }
        Returns: undefined
      }
      save_generator_job_state: {
        Args: { p_id: string; p_state: Json; p_token: string }
        Returns: boolean
      }
      save_memory_book_auto_renewal: {
        Args: {
          _assets_verified: boolean
          _book: string
          _confirm: boolean
          _enabled: boolean
          _offer: string
          _price: number
          _user: string
          _version: string
        }
        Returns: Json
      }
      save_product_music_brief: {
        Args: {
          _brief: Json
          _kind: string
          _order: string
          _product: string
          _user: string
        }
        Returns: undefined
      }
      select_create_card_music: {
        Args: {
          _generation_id: string
          _mode: string
          _order_id: string
          _track_id: string
          _user_id: string
        }
        Returns: undefined
      }
      select_product_music_generation: {
        Args: {
          _operation: string
          _order: string
          _product: string
          _user: string
        }
        Returns: undefined
      }
      set_generator_incident_state: {
        Args: {
          p_actor: string
          p_incident: string
          p_reason: string
          p_state: string
        }
        Returns: boolean
      }
      set_generator_wait_seconds: {
        Args: { p_actor: string; p_function: string; p_seconds: number }
        Returns: Json
      }
      settle_image_attempt:
        | {
            Args: {
              _action: string
              _error_code?: string
              _id: string
              _outcome?: string
              _provider_key?: string
              _provider_task_id?: string
              _user_id: string
            }
            Returns: Json
          }
        | {
            Args: {
              _action: string
              _claim_token: string
              _error_code?: string
              _id: string
              _outcome?: string
              _provider_key?: string
              _provider_task_id?: string
              _user_id: string
            }
            Returns: Json
          }
      site_design_background_references: {
        Args: { _asset?: string }
        Returns: {
          asset_id: string
          detail: string
          kind: string
          ref_id: string
          ref_name: string
        }[]
      }
      site_design_claim_background_removal: {
        Args: { _actor: string; _asset: string; _token: string }
        Returns: Json
      }
      site_design_finish_background_removal: {
        Args: {
          _b2: string
          _error: string
          _operation: string
          _r2: string
          _token: string
          _touched: boolean
        }
        Returns: string
      }
      site_media_readable: {
        Args: { _bucket: string; _path: string }
        Returns: boolean
      }
      staff_section: {
        Args: { _section: string; _user_id: string }
        Returns: boolean
      }
      storage_admin_bucket_usage: {
        Args: Record<PropertyKey, never>
        Returns: {
          bucket_id: string
          bytes: number
          objects: number
        }[]
      }
      support_accept_request: { Args: { _request: string }; Returns: string }
      support_action_log: {
        Args: { _limit: number; _offset: number; _source: string }
        Returns: Json
      }
      support_add_note: {
        Args: { _body: string; _key: string; _request: string }
        Returns: string
      }
      support_admin_customers: {
        Args: {
          _limit: number
          _offset: number
          _reference: string
          _user: string
        }
        Returns: Json
      }
      support_admin_mark_read: {
        Args: { _request: string }
        Returns: undefined
      }
      support_admin_overview: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      support_admin_send_message: {
        Args: {
          _body: string
          _key: string
          _request: string
          _with_files?: boolean
        }
        Returns: Json
      }
      support_admin_set_priority: {
        Args: { _priority: string; _request: string }
        Returns: string
      }
      support_admin_set_status: {
        Args: { _request: string; _status: string }
        Returns: string
      }
      support_ai_budget_save: {
        Args: { _daily: number; _monthly: number }
        Returns: undefined
      }
      support_ai_claim: {
        Args: { _actor: string; _kind: string; _request: string }
        Returns: Json
      }
      support_ai_cost: {
        Args: {
          _chars_out: number
          _cost: number
          _currency?: string
          _run: string
          _tokens_in: number
          _tokens_out: number
        }
        Returns: undefined
      }
      support_ai_finish: {
        Args: {
          _article: string
          _body: string
          _chars_out: number
          _error: string
          _pause_seconds: number
          _reason: string
          _run: string
          _status: string
        }
        Returns: string
      }
      support_ai_handover: {
        Args: { _reason: string; _request: string; _run: string }
        Returns: boolean
      }
      support_ai_on: { Args: Record<PropertyKey, never>; Returns: boolean }
      support_ai_pending: { Args: { _limit: number }; Returns: string[] }
      support_ai_reap: { Args: Record<PropertyKey, never>; Returns: number }
      support_ai_request_human: { Args: { _request: string }; Returns: string }
      support_ai_settings_save: {
        Args: {
          _concurrent: number
          _context: number
          _currency: string
          _customer: boolean
          _daily: number
          _enabled: boolean
          _monthly: number
          _operator: boolean
          _price: number
          _reply: number
          _resume?: boolean
        }
        Returns: undefined
      }
      support_ai_spend: {
        Args: { _chars_in: number; _run: string }
        Returns: string
      }
      support_ai_spending: { Args: Record<PropertyKey, never>; Returns: Json }
      support_ai_stats: { Args: Record<PropertyKey, never>; Returns: Json }
      support_ai_unanswered_review: { Args: { _id: string }; Returns: number }
      support_alerts: { Args: Record<PropertyKey, never>; Returns: Json }
      support_assign_request: {
        Args: { _request: string; _to: string }
        Returns: string
      }
      support_assist_ack: {
        Args: { _action: string; _applied: boolean; _session: string }
        Returns: Json
      }
      support_assist_act: {
        Args: {
          _base: Json
          _field: string
          _key: string
          _session: string
          _value: Json
        }
        Returns: Json
      }
      support_assist_check: {
        Args: { _session: string }
        Returns: {
          client_key: string
          consent_at: string | null
          customer_id: string
          customer_seen_at: string | null
          delete_after: string | null
          duration_minutes: number
          editor_seen_at: string | null
          end_reason: string | null
          ended_at: string | null
          ended_by: string | null
          expires_at: string | null
          id: string
          operator_id: string
          operator_name: string
          product: string
          project_id: string
          project_state: NonNullable<Json>
          purpose: string
          request_expires_at: string
          request_id: string
          requested_at: string
          retention_hold: boolean
          started_at: string | null
          state_at: string | null
          status: string
        }
        SetofOptions: {
          from: "*"
          to: "support_assist_sessions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      support_assist_close: {
        Args: {
          _actor: string
          _actor_type: string
          _reason: string
          _session: string
        }
        Returns: undefined
      }
      support_assist_decide: {
        Args: { _accept: boolean; _session: string }
        Returns: Json
      }
      support_assist_end: { Args: { _session: string }; Returns: Json }
      support_assist_log: {
        Args: {
          _actor: string
          _actor_type: string
          _detail: Json
          _kind: string
          _session: string
        }
        Returns: undefined
      }
      support_assist_logout: { Args: Record<PropertyKey, never>; Returns: Json }
      support_assist_mine: { Args: Record<PropertyKey, never>; Returns: Json }
      support_assist_on: { Args: Record<PropertyKey, never>; Returns: boolean }
      support_assist_presence: {
        Args: { _session: string; _state: Json }
        Returns: Json
      }
      support_assist_request: {
        Args: {
          _key: string
          _project: string
          _purpose: string
          _request: string
        }
        Returns: Json
      }
      support_assist_ring: { Args: { _session: string }; Returns: undefined }
      support_assist_settings_save: {
        Args: { _enabled: boolean; _minutes: number }
        Returns: undefined
      }
      support_assist_terminate: { Args: { _session: string }; Returns: Json }
      support_assist_valid: {
        Args: { _field: string; _product: string; _value: Json }
        Returns: boolean
      }
      support_assist_viewed: { Args: { _session: string }; Returns: Json }
      support_auto_assign: { Args: { _request: string }; Returns: string }
      support_auto_assign_queue: { Args: { _limit?: number }; Returns: number }
      support_can: { Args: { _perm: string; _user: string }; Returns: boolean }
      support_can_open: {
        Args: { _request: string; _user: string }
        Returns: boolean
      }
      support_chat_directory: {
        Args: { _q: string; _viewer: string }
        Returns: Json
      }
      support_chat_list: { Args: { _viewer: string }; Returns: Json }
      support_chat_mark_read: { Args: { _chat: string }; Returns: undefined }
      support_chat_member: {
        Args: { _chat: string; _user: string }
        Returns: boolean
      }
      support_chat_open_direct: { Args: { _other: string }; Returns: string }
      support_chat_send: {
        Args: {
          _body: string
          _chat: string
          _key: string
          _kind: string
          _request: string
          _with_files?: boolean
        }
        Returns: Json
      }
      support_chat_unread: { Args: { _viewer: string }; Returns: number }
      support_clean: { Args: { _max: number; _value: string }; Returns: string }
      support_cleanup_batch: { Args: { _limit: number }; Returns: Json }
      support_cleanup_file_done: {
        Args: { _error: string; _id: string; _ok: boolean }
        Returns: undefined
      }
      support_cleanup_files_claim: { Args: { _limit: number }; Returns: Json }
      support_cleanup_finish: {
        Args: {
          _deleted: number
          _error: string
          _failed: number
          _run: string
        }
        Returns: undefined
      }
      support_create_request: {
        Args: {
          _body: string
          _context: Json
          _key: string
          _language: string
          _subject: string
          _with_files?: boolean
        }
        Returns: Json
      }
      support_customer_permitted: {
        Args: { _customer: string; _user: string }
        Returns: boolean
      }
      support_desk_state: {
        Args: { _present: boolean; _user: string }
        Returns: Json
      }
      support_handles: {
        Args: { _assigned: string; _user: string }
        Returns: boolean
      }
      support_in_scope: {
        Args: { _section: string; _user: string }
        Returns: boolean
      }
      support_kb_save: {
        Args: {
          _approve: boolean
          _body: string
          _enabled: boolean
          _id: string
          _keywords: string
          _kind: string
          _language: string
          _product: string
          _title: string
          _topic: string
        }
        Returns: string
      }
      support_mark_read: { Args: { _request: string }; Returns: undefined }
      support_monitor: { Args: Record<PropertyKey, never>; Returns: Json }
      support_now_counts: { Args: Record<PropertyKey, never>; Returns: Json }
      support_operator_eligible: { Args: { _user: string }; Returns: boolean }
      support_operator_limit: { Args: { _user: string }; Returns: number }
      support_operator_load: { Args: { _user: string }; Returns: number }
      support_operator_save: {
        Args: {
          _active: boolean
          _display_name: string
          _employee_name: string
          _job_title: string
          _max_active: number
          _permissions: string[]
          _products: string[]
          _user: string
        }
        Returns: Json
      }
      support_operator_stats: {
        Args: { _from: string; _operator?: string; _to: string }
        Returns: Json
      }
      support_operators_overview: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      support_perms: { Args: Record<PropertyKey, never>; Returns: string[] }
      support_products: { Args: { _user: string }; Returns: string[] }
      support_rate_request: {
        Args: { _comment: string; _rating: number; _request: string }
        Returns: undefined
      }
      support_resolve_request: { Args: { _request: string }; Returns: string }
      support_retention_hold: {
        Args: { _hold: boolean; _request: string }
        Returns: undefined
      }
      support_satisfaction: {
        Args: {
          _from: string
          _limit: number
          _offset: number
          _operator: string
          _to: string
        }
        Returns: Json
      }
      support_sees_all: { Args: { _user: string }; Returns: boolean }
      support_send_message: {
        Args: {
          _body: string
          _key: string
          _language: string
          _request: string
          _with_files?: boolean
        }
        Returns: Json
      }
      support_set_assignee: {
        Args: {
          _actor: string
          _from: string
          _kind: string
          _request: string
          _to: string
        }
        Returns: undefined
      }
      support_set_availability: { Args: { _status: string }; Returns: string }
      support_set_language: { Args: { _language: string }; Returns: undefined }
      support_settings_save: {
        Args: { _auto_assign: boolean; _default_max: number }
        Returns: undefined
      }
      support_staff: { Args: { _user: string }; Returns: boolean }
      support_staff_customers: {
        Args: {
          _limit: number
          _offset: number
          _reference: string
          _user: string
          _viewer: string
        }
        Returns: Json
      }
      support_staff_customers_scoped: {
        Args: {
          _limit: number
          _offset: number
          _reference: string
          _user: string
          _viewer: string
        }
        Returns: Json
      }
      support_staff_overview: { Args: { _viewer: string }; Returns: Json }
      support_stage8_settings_save: {
        Args: { _confirm: boolean; _retention: Json; _settings: Json }
        Returns: undefined
      }
      support_stats: { Args: { _from: string; _to: string }; Returns: Json }
      support_transfer_request: {
        Args: { _request: string; _to: string }
        Returns: string
      }
      support_translation_claim: {
        Args: {
          _kind: string
          _limit?: number
          _max_chars?: number
          _scope: string
          _target: string
        }
        Returns: Json
      }
      support_translation_finish: {
        Args: {
          _error: string
          _pause_seconds?: number
          _results: Json
          _token: string
        }
        Returns: undefined
      }
      support_translation_settings_save: {
        Args: {
          _currency: string
          _customer: boolean
          _daily: number
          _enabled: boolean
          _internal: boolean
          _monthly: number
          _price: number
          _resume?: boolean
        }
        Returns: undefined
      }
      support_translation_stats: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      touch_generator_queue_jobs: {
        Args: { p_job_keys: string[] }
        Returns: number
      }
      verify_create_card_photo: {
        Args: {
          _faces: number
          _id: string
          _max_faces: number
          _max_photos: number
          _sha: string
          _user: string
        }
        Returns: undefined
      }
      verify_create_card_photo_v2: {
        Args: {
          _faces: number
          _id: string
          _max_faces: number
          _max_photos: number
          _sha: string
          _user: string
        }
        Returns: undefined
      }
      verify_live_card_photo: {
        Args: {
          _faces: number
          _id: string
          _max_faces: number
          _max_photos: number
          _sha: string
          _user: string
        }
        Returns: undefined
      }
    }
    Enums: {
      account_status: "active" | "suspended" | "deleted"
      app_role: "customer" | "editor" | "admin" | "super_admin"
      asset_processing_status: "pending" | "processing" | "ready" | "failed"
      asset_type:
        | "image"
        | "animated_image"
        | "video"
        | "audio"
        | "song"
        | "voiceover"
        | "cartoon"
        | "voice_sample"
        | "document"
        | "other"
      asset_visibility: "public" | "private" | "restricted"
      background_status: "draft" | "active" | "hidden" | "archived"
      credit_txn_type:
        | "purchase"
        | "subscription_grant"
        | "order_reservation"
        | "order_charge"
        | "refund"
        | "cashback"
        | "promotional_bonus"
        | "manual_adjustment"
        | "expiration"
        | "storage_extension"
        | "gift_redemption"
        | "charity_donation"
      generation_job_status:
        | "pending"
        | "queued"
        | "running"
        | "completed"
        | "failed"
        | "cancelled"
        | "retrying"
      moderation_status: "pending" | "approved" | "rejected"
      notification_channel: "email" | "sms" | "push" | "in_app"
      notification_status:
        | "pending"
        | "sent"
        | "delivered"
        | "failed"
        | "cancelled"
      order_status:
        | "draft"
        | "awaiting_payment"
        | "paid"
        | "queued"
        | "processing"
        | "review"
        | "completed"
        | "failed"
        | "cancelled"
        | "refunded"
      orientation: "vertical" | "square" | "horizontal"
      translation_status:
        | "missing"
        | "draft"
        | "machine_translated"
        | "needs_review"
        | "approved"
        | "published"
      variant_status: "draft" | "review" | "published" | "hidden" | "archived"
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
      account_status: ["active", "suspended", "deleted"],
      app_role: ["customer", "editor", "admin", "super_admin"],
      asset_processing_status: ["pending", "processing", "ready", "failed"],
      asset_type: [
        "image",
        "animated_image",
        "video",
        "audio",
        "song",
        "voiceover",
        "cartoon",
        "voice_sample",
        "document",
        "other",
      ],
      asset_visibility: ["public", "private", "restricted"],
      background_status: ["draft", "active", "hidden", "archived"],
      credit_txn_type: [
        "purchase",
        "subscription_grant",
        "order_reservation",
        "order_charge",
        "refund",
        "cashback",
        "promotional_bonus",
        "manual_adjustment",
        "expiration",
        "storage_extension",
        "gift_redemption",
        "charity_donation",
      ],
      generation_job_status: [
        "pending",
        "queued",
        "running",
        "completed",
        "failed",
        "cancelled",
        "retrying",
      ],
      moderation_status: ["pending", "approved", "rejected"],
      notification_channel: ["email", "sms", "push", "in_app"],
      notification_status: [
        "pending",
        "sent",
        "delivered",
        "failed",
        "cancelled",
      ],
      order_status: [
        "draft",
        "awaiting_payment",
        "paid",
        "queued",
        "processing",
        "review",
        "completed",
        "failed",
        "cancelled",
        "refunded",
      ],
      orientation: ["vertical", "square", "horizontal"],
      translation_status: [
        "missing",
        "draft",
        "machine_translated",
        "needs_review",
        "approved",
        "published",
      ],
      variant_status: ["draft", "review", "published", "hidden", "archived"],
    },
  },
} as const
