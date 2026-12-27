import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { queryClient } from "@/lib/queries";
import { router } from "@/router";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={300}>
        <RouterProvider router={router} />
        <Toaster
          // Di kanan bawah, supaya tidak menutupi tab, tombol, atau baris yang sedang dijadwalkan. Di HP di atas menu bawah.
          position="bottom-right"
          mobileOffset={{ bottom: "calc(5.25rem + env(safe-area-inset-bottom))" }}
          toastOptions={{ style: { fontSize: "0.8125rem", background: "var(--popover)", color: "var(--popover-foreground)", borderColor: "var(--border)" } }}
        />
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>,
);
