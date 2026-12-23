import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import type { Database } from "@/types/database";
import { getPublicSupabaseEnv } from "@/lib/env";

const PRIVATE_PREFIXES = ["/dashboard", "/forms", "/templates", "/responses", "/settings", "/clients", "/c", "/team", "/audit", "/integrations", "/prospecting", "/agents", "/overview"];

function isPrivate(pathname: string) {
  return pathname === "/" || PRIVATE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Renova a sessão do Supabase a cada requisição e barra o acesso anônimo ao painel.
 * A autorização (é o administrador?) é verificada novamente perto dos dados,
 * em lib/auth.ts e em cada Server Action — o proxy é só a primeira barreira.
 */
export async function proxy(request: NextRequest) {
  const env = getPublicSupabaseEnv();
  const { pathname } = request.nextUrl;

  // Sem configuração: o painel mostra a tela de configuração no /login.
  if (!env) {
    if (isPrivate(pathname)) return NextResponse.redirect(new URL("/login", request.url));
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(env.url, env.key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && isPrivate(pathname)) {
    const loginUrl = new URL("/login", request.url);
    if (pathname !== "/") loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (user && (pathname === "/login" || pathname === "/")) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return response;
}

export const config = {
  matcher: [
    // Ignora estáticos, imagens, a página pública e os endpoints públicos.
    "/((?!_next/static|_next/image|favicon.ico|f/|api/public/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
