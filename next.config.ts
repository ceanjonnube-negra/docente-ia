import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // Permite que el servidor de desarrollo acepte el WebSocket de HMR
  // cuando la app se abre desde otro dispositivo en la misma red local
  // (ej. probar en el iPhone vía http://192.168.1.10:3000) — sin esto,
  // Next.js rechaza esa conexión por seguridad y el cliente de desarrollo
  // se queda a medio inicializar (pantalla en blanco). Solo afecta al
  // servidor de desarrollo local, no a producción.
  allowedDevOrigins: ["192.168.1.10"],
  // pdf-parse usa pdf.js y el módulo nativo @napi-rs/canvas: se cargan desde
  // node_modules en el servidor (no se empaquetan) para que el binario
  // nativo esté disponible en Vercel.
  serverExternalPackages: ["pdf-parse", "@napi-rs/canvas"],
  // V3-B (reparación localizada): el mismo interruptor del servidor decide en
  // el cliente si se muestra la advertencia de errores residuales de un
  // material (lib/verificacion/advertencia.ts). Se fija en el build.
  env: {
    CORRECCION_REPARACION: process.env.CORRECCION_REPARACION ?? "",
  },
  // /dashboard/chat es un alias heredado (varios enlaces existentes,
  // ej. el ícono central de Inicio, todavía apuntan aquí) — la decisión
  // de a dónde va vive en la configuración de rutas, no en un
  // useEffect + router.replace() dentro de un componente (ver RFC-0001:
  // Chat IA como Entry Point). /dashboard ya abre el panel del Chat IA
  // directo al montar (ver app/dashboard/page.tsx), así que este alias
  // solo necesita aterrizar ahí — nunca ejecuta código de React.
  async redirects() {
    return [
      {
        source: "/dashboard/chat",
        destination: "/dashboard",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
