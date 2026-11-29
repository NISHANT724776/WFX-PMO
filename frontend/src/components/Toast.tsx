"use client";

// The toast system now lives in components/ui/toast.tsx (success, error, warning, info, undo). This file keeps the old import path working.
export { ToastProvider, useToast } from "@/components/ui/toast";
