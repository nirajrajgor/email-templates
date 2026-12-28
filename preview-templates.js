// How the preview page shows each template: its title and the colors that people
// can change. A template that is missing here opens Purchase Confirmation.

const supabaseTemplate = (title) => ({
  title: `Supabase ${title}`,
  background: "#f3f4f6",
  brand: "#4f46e5",
  back: "./supabase.html",
  integration: "Supabase",
});

// The brand black is below the customizer's saturation gate, so opt it in.
const betterAuthTemplate = (title) => ({
  title: `Better Auth ${title}`,
  background: "#ffffff",
  brand: "#18181b",
  themedExtra: ["#18181b"],
  back: "./better-auth.html",
  integration: "Better Auth",
});

export const previewTemplates = {
  "purchase-confirmation": {
    title: "Purchase Confirmation Emailer",
    background: "#f4f4f4",
    brand: "#00bfa5",
  },
  "product-confirmation": {
    title: "Product Confirmation Emailer",
    background: "#f4f4f4",
  },
  "ecommerce-order": {
    title: "Ecommerce Order Emailer",
    background: "#fff5f0",
    brand: "#ff4d4d",
  },
  "shipping-confirmation": {
    title: "Shipping Confirmation Emailer",
    background: "#eff6ff",
    brand: "#2563eb",
  },
  "promotional-offer": {
    title: "Promotional Offer Emailer",
    background: "#ff9b12",
    brand: "#ff9b12",
  },
  "shopping-deals": {
    title: "Shopping Deals Emailer",
    background: "#f4f4f4",
    brand: "#7cff64",
  },
  "gift-decor": {
    title: "Gift Decor Emailer",
    background: "rgb(36, 3, 54)",
    brand: "#ffd700",
    accent: "#663399",
  },
  "product-announcements": {
    title: "Product Announcements Emailer",
    background: "#ffffff",
    brand: "#4f46e5",
    pinned: ["#dcfce7", "#f0fdf4", "#166534"],
  },
  "ai-newsletter": {
    title: "AI Newsletter Emailer",
    background: "#06120d",
    brand: "#007bff",
  },
  "music-event-promotion": {
    title: "Music Event Promotion Emailer",
    background: "#f4f4f4",
    brand: "#ffd700",
    accent: "#007bff",
  },
  "abandoned-cart": {
    title: "Abandoned Cart Emailer",
    background: "#ffffff",
    brand: "#0ea5e9",
  },
  "password-reset": {
    title: "Password Reset Emailer",
    background: "#f4f4f4",
    brand: "#667eea",
  },
  "account-verification": {
    title: "Account Verification Emailer",
    background: "#fafaf9",
    brand: "#d4a574",
    themedExtra: ["#8b7355", "#a8998a", "#5c4b37", "#e8e3dd"],
  },
  "supabase-confirm-signup": supabaseTemplate("Confirm Signup"),
  "supabase-change-email": supabaseTemplate("Change Email Address"),
  "supabase-email-otp": supabaseTemplate("Email OTP"),
  "supabase-invite-user": supabaseTemplate("Invite User"),
  "supabase-magic-link": supabaseTemplate("Magic Link"),
  "supabase-reauthentication": supabaseTemplate("Reauthentication"),
  "supabase-reset-password": supabaseTemplate("Reset Password"),
  "supabase-password-changed": supabaseTemplate("Password Changed"),
  "better-auth-verify-email": betterAuthTemplate("Verify Email"),
  "better-auth-reset-password": betterAuthTemplate("Reset Password"),
  "better-auth-magic-link": betterAuthTemplate("Magic Link"),
  "better-auth-email-otp": betterAuthTemplate("Email OTP"),
  "better-auth-invite-member": betterAuthTemplate("Organization Invite"),
  "better-auth-change-email": betterAuthTemplate("Change Email"),
  "better-auth-delete-account": betterAuthTemplate("Delete Account"),
  "welcome-onboarding": {
    title: "Welcome Onboarding Emailer",
    background: "#f4f4f4",
    brand: "#f59e0b",
  },
  "product-review": {
    title: "Product Review HTML Template",
    background: "#f4f4f4",
    brand: "#065f46",
  },
  reengagement: {
    title: "Re-engagement HTML Email",
    background: "#f8fafc",
    brand: "#f97316",
  },
  "account-billing-update": {
    title: "Account & Billing Update Emailer",
    background: "#eef2f7",
    brand: "#2563eb",
    pinned: ["#f59e0b"],
  },
  "product-promotion": {
    title: "Product Promotion HTML Email Template",
    background: "#141a08",
    brand: "#c9d36a",
  },
  "back-in-stock": {
    title: "Back in Stock Emailer",
    background: "#f0fdf4",
    brand: "#059669",
    pinned: ["#b45309", "#fef3c7"],
  },
  "order-adjustment": {
    title: "Order Adjustment Emailer",
    background: "#f4f4f5",
    brand: "#4f46e5",
    pinned: ["#b42318", "#067647"],
  },
  "order-cancelled": {
    title: "Order Cancelled Emailer",
    background: "#eef1ee",
    brand: "#2f6f4f",
  },
  "order-delivered": {
    title: "Order Delivered Emailer",
    background: "#ececee",
    brand: "#d4f26a",
  },
  "payment-failed": {
    title: "Payment Failed Emailer",
    background: "#eeeef0",
    brand: "#dc2626",
  },
  "trial-ending": {
    title: "Trial Ending Emailer",
    background: "#f6f5f1",
    brand: "#0f766e",
  },
  "usage-limit": {
    title: "Usage Limit Emailer",
    background: "#eef0f3",
    brand: "#3b5bdb",
    pinned: ["#b45309", "#f2b77d", "#dc2626", "#b42318", "#fef2f2", "#7f1d1d"],
  },
  "login-alert": {
    title: "Login Alert Emailer",
    background: "#e7e7ea",
    brand: "#18181b",
    themedExtra: ["#18181b"],
    accent: "#ea580c",
  },
  "appointment-reminder": {
    title: "Appointment Reminder Emailer",
    background: "#eef1ef",
    brand: "#134e4a",
  },
  "policy-update": {
    title: "Policy Update Emailer",
    background: "#eef0f4",
    brand: "#1e2a4a",
    accent: "#2563eb",
  },
  referral: {
    title: "Referral Emailer",
    background: "#f7f3ec",
    brand: "#d9431c",
  },
  birthday: {
    title: "Birthday Emailer",
    background: "#f3f1ee",
    brand: "#d6336c",
    pinned: ["#f5a524"],
  },
  "browse-abandonment": {
    title: "Browse Abandonment Emailer",
    background: "#f2efea",
    brand: "#552a5e",
  },
  "replenishment-reminder": {
    title: "Replenishment Reminder Emailer",
    background: "#f3f0ea",
    brand: "#9a3412",
  },
  "gift-card": {
    title: "Gift Card Emailer",
    background: "#ebe8e1",
    brand: "#14213d",
  },
  "webinar-invitation": {
    title: "Webinar Invitation Emailer",
    background: "#f1eef9",
    brand: "#4c1d95",
  },
  "subscription-cancelled": {
    title: "Subscription Cancelled Emailer",
    background: "#f3f2ee",
    brand: "#0f766e",
  },
  "price-drop": {
    title: "Price Drop Emailer",
    background: "#eceff2",
    brand: "#9f1239",
  },
  "support-ticket-confirmation": {
    title: "Support Ticket Confirmation Emailer",
    background: "#e8e7e2",
    brand: "#a03b12",
  },
  "weekly-report": {
    title: "Weekly Report Emailer",
    background: "#edf1ee",
    brand: "#0f6b4f",
    pinned: ["#157347", "#b42318"],
    themedExtra: ["#bcd3ca", "#f1f5f3", "#edf1ee"],
  },
  "waitlist-confirmation": {
    title: "Waitlist Confirmation Emailer",
    background: "#e9ecf5",
    brand: "#2340c8",
    themedExtra: ["#dfe3ec", "#e9ecf5"],
  },
  "comment-mention": {
    title: "Comment Mention Emailer",
    background: "#e6ecee",
    brand: "#0b5c7a",
    themedExtra: ["#dce4e7", "#e6ecee"],
  },
  "event-ticket": {
    title: "Event Ticket Emailer",
    background: "#e9e9dc",
    brand: "#47561b",
    themedExtra: ["#dddfce", "#e9e9dc"],
  },
  "loyalty-points-update": {
    title: "Loyalty Points Update Emailer",
    background: "#efe6e7",
    brand: "#4a1722",
    pinned: ["#f5b04c", "#2c1517"],
    themedExtra: ["#74404b", "#eadfe0", "#efe6e7"],
  },
  "year-in-review": {
    title: "Year in Review Emailer",
    background: "#e3e7ec",
    brand: "#0c2340",
    pinned: ["#f2601d"],
    themedExtra: ["#5d7796", "#dbe1e8", "#e3e7ec"],
  },
};
