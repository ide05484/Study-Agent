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
    PostgrestVersion: "14.18"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      books: {
        Row: {
          created_at: string
          current_round: number
          current_unit: number
          daily_amount: number | null
          id: string
          round_targets: string[]
          subject: Database["public"]["Enums"]["subject"]
          target_rounds: number
          title: string
          total_units: number
          unit: Database["public"]["Enums"]["book_unit"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          current_round?: number
          current_unit?: number
          daily_amount?: number | null
          id?: string
          round_targets?: string[]
          subject: Database["public"]["Enums"]["subject"]
          target_rounds?: number
          title: string
          total_units: number
          unit?: Database["public"]["Enums"]["book_unit"]
          user_id: string
        }
        Update: {
          created_at?: string
          current_round?: number
          current_unit?: number
          daily_amount?: number | null
          id?: string
          round_targets?: string[]
          subject?: Database["public"]["Enums"]["subject"]
          target_rounds?: number
          title?: string
          total_units?: number
          unit?: Database["public"]["Enums"]["book_unit"]
          user_id?: string
        }
        Relationships: []
      }
      chat_messages: {
        Row: {
          action: Json | null
          content: string
          created_at: string
          handled_at: string | null
          id: string
          role: Database["public"]["Enums"]["chat_role"]
          subject: Database["public"]["Enums"]["subject"] | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action?: Json | null
          content: string
          created_at?: string
          handled_at?: string | null
          id?: string
          role: Database["public"]["Enums"]["chat_role"]
          subject?: Database["public"]["Enums"]["subject"] | null
          user_id: string
        }
        Update: {
          action?: Json | null
          content?: string
          created_at?: string
          handled_at?: string | null
          id?: string
          role?: Database["public"]["Enums"]["chat_role"]
          subject?: Database["public"]["Enums"]["subject"] | null
          user_id?: string
        }
        Relationships: []
      }
      daily_tasks: {
        Row: {
          book_id: string
          created_at: string
          end_unit: number
          id: string
          round: number
          start_unit: number
          status: Database["public"]["Enums"]["task_status"]
          task_date: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          book_id: string
          created_at?: string
          end_unit: number
          id?: string
          round?: number
          start_unit: number
          status?: Database["public"]["Enums"]["task_status"]
          task_date: string
          user_id: string
        }
        Update: {
          book_id?: string
          created_at?: string
          end_unit?: number
          id?: string
          round?: number
          start_unit?: number
          status?: Database["public"]["Enums"]["task_status"]
          task_date?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "daily_tasks_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      goals: {
        Row: {
          achieved_at: string | null
          created_at: string
          due_date: string | null
          id: string
          kind: Database["public"]["Enums"]["goal_kind"]
          subject: Database["public"]["Enums"]["subject"] | null
          target_score: number | null
          title: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          achieved_at?: string | null
          created_at?: string
          due_date?: string | null
          id?: string
          kind: Database["public"]["Enums"]["goal_kind"]
          subject?: Database["public"]["Enums"]["subject"] | null
          target_score?: number | null
          title: string
          user_id: string
        }
        Update: {
          achieved_at?: string | null
          created_at?: string
          due_date?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["goal_kind"]
          subject?: Database["public"]["Enums"]["subject"] | null
          target_score?: number | null
          title?: string
          user_id?: string
        }
        Relationships: []
      }
      mock_exam_scores: {
        Row: {
          mock_exam_id: string
          score: number
          subject: Database["public"]["Enums"]["subject"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          mock_exam_id: string
          score: number
          subject: Database["public"]["Enums"]["subject"]
          user_id: string
        }
        Update: {
          mock_exam_id?: string
          score?: number
          subject?: Database["public"]["Enums"]["subject"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mock_exam_scores_mock_exam_id_fkey"
            columns: ["mock_exam_id"]
            isOneToOne: false
            referencedRelation: "mock_exams"
            referencedColumns: ["id"]
          },
        ]
      }
      mock_exams: {
        Row: {
          created_at: string
          id: string
          kind: Database["public"]["Enums"]["exam_kind"]
          name: string
          taken_on: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          kind?: Database["public"]["Enums"]["exam_kind"]
          name: string
          taken_on: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: Database["public"]["Enums"]["exam_kind"]
          name?: string
          taken_on?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string
          display_name: string | null
          exam_date: string | null
          id: string
          last_replanned_on: string | null
          notify_channel: Database["public"]["Enums"]["notify_channel"]
          notify_time: string
          target_total_score: number | null
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_name?: string | null
          exam_date?: string | null
          id: string
          last_replanned_on?: string | null
          notify_channel?: Database["public"]["Enums"]["notify_channel"]
          notify_time?: string
          target_total_score?: number | null
          timezone?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          exam_date?: string | null
          id?: string
          last_replanned_on?: string | null
          notify_channel?: Database["public"]["Enums"]["notify_channel"]
          notify_time?: string
          target_total_score?: number | null
          timezone?: string
          updated_at?: string
        }
        Relationships: []
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          p256dh: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          p256dh: string
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          p256dh?: string
          user_id?: string
        }
        Relationships: []
      }
      study_logs: {
        Row: {
          book_id: string | null
          created_at: string
          end_unit: number | null
          id: string
          questions_solved: number | null
          questions_wrong: number | null
          source_message_id: string | null
          start_unit: number | null
          study_date: string
          subject: Database["public"]["Enums"]["subject"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          book_id?: string | null
          created_at?: string
          end_unit?: number | null
          id?: string
          questions_solved?: number | null
          questions_wrong?: number | null
          source_message_id?: string | null
          start_unit?: number | null
          study_date?: string
          subject: Database["public"]["Enums"]["subject"]
          user_id: string
        }
        Update: {
          book_id?: string | null
          created_at?: string
          end_unit?: number | null
          id?: string
          questions_solved?: number | null
          questions_wrong?: number | null
          source_message_id?: string | null
          start_unit?: number | null
          study_date?: string
          subject?: Database["public"]["Enums"]["subject"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "study_logs_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "study_logs_source_message_id_fkey"
            columns: ["source_message_id"]
            isOneToOne: false
            referencedRelation: "chat_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      study_methods: {
        Row: {
          heading: string
          items: NonNullable<Json>
          kind: string
          position: number
          topic: string
        }
        ComputedFields: never
        Insert: {
          heading: string
          items: NonNullable<Json>
          kind: string
          position: number
          topic: string
        }
        Update: {
          heading?: string
          items?: NonNullable<Json>
          kind?: string
          position?: number
          topic?: string
        }
        Relationships: []
      }
      study_time: {
        Row: {
          created_at: string
          minutes: number
          study_date: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          minutes: number
          study_date: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          minutes?: number
          study_date?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      study_tips: {
        Row: {
          content: string
          created_at: string
          id: string
          source_message_id: string | null
          subject: Database["public"]["Enums"]["subject"] | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string
          id?: string
          source_message_id?: string | null
          subject?: Database["public"]["Enums"]["subject"] | null
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          source_message_id?: string | null
          subject?: Database["public"]["Enums"]["subject"] | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "study_tips_source_message_id_fkey"
            columns: ["source_message_id"]
            isOneToOne: false
            referencedRelation: "chat_messages"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      claim_user_messages: {
        Args: { p_from: string; p_message_id: string; p_to: string }
        Returns: boolean
      }
      discard_user_message: {
        Args: { p_from: string; p_message_id: string; p_to: string }
        Returns: boolean
      }
      insert_first_message: {
        Args: {
          p_action: Json
          p_content: string
          p_from: string
          p_to: string
        }
        Returns: string
      }
      record_study_time: {
        Args: { p_add: boolean; p_date: string; p_minutes: number }
        Returns: number
      }
      replace_daily_tasks: {
        Args: { p_from: string; p_tasks: Json }
        Returns: number
      }
      replace_daily_tasks_for_user: {
        Args: { p_from: string; p_tasks: Json; p_user_id: string }
        Returns: number
      }
      report_progress: {
        Args: {
          p_book_id: string
          p_date: string
          p_end_unit: number
          p_round: number
        }
        Returns: undefined
      }
      set_task_done: {
        Args: { p_done: boolean; p_task_id: string }
        Returns: undefined
      }
    }
    Enums: {
      book_unit: "day" | "chapter" | "session"
      chat_role: "user" | "assistant"
      exam_kind: "mock" | "official"
      goal_kind: "final" | "short_term"
      notify_channel: "pwa" | "kakao"
      subject: "korean" | "english" | "public_health" | "health_admin"
      task_status: "pending" | "done" | "partial" | "skipped"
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
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      book_unit: ["day", "chapter", "session"],
      chat_role: ["user", "assistant"],
      exam_kind: ["mock", "official"],
      goal_kind: ["final", "short_term"],
      notify_channel: ["pwa", "kakao"],
      subject: ["korean", "english", "public_health", "health_admin"],
      task_status: ["pending", "done", "partial", "skipped"],
    },
  },
} as const
