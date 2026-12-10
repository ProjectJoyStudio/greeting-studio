import { createFileRoute } from "@tanstack/react-router";
import { UserVideoGreetingsPage } from "@/components/admin/user-video-greetings/UserVideoGreetingsPage";

export const Route = createFileRoute("/admin/user-video-greetings")({
  head: () => ({ meta: [
    { title: "Project Joy — User video greetings" },
    { name: "robots", content: "noindex, nofollow" },
  ] }),
  component: UserVideoGreetingsPage,
});
