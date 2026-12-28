import { withAuth } from "next-auth/middleware";

export default withAuth({
  pages: {
    signIn: "/login",
  },
});

export const config = {
  matcher: [
    "/((?!(?:api/auth|login|privacy)(?:/|$)|_next/static|_next/image|favicon.ico|$).*)",
  ],
};
