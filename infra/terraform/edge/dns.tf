# El dominio de marca entra al estado con `allow_overwrite`: el primer apply con
# dns_target = "amplify" deja los registros exactamente como estaban (mismo destino) y
# desde ahí Terraform los gobierna. El cutover es `dns_target = "edge"`; la reversa,
# volver a "amplify". El subdominio `dev` no se toca: sigue directo en Amplify.

locals {
  dns_targets = {
    amplify = {
      domain  = var.amplify_cdn_domain
      zone_id = "Z2FDTNDATAQYW2" # zona global de CloudFront, la que usa el alias actual
    }
    edge = {
      domain  = aws_cloudfront_distribution.edge.domain_name
      zone_id = aws_cloudfront_distribution.edge.hosted_zone_id
    }
  }
  dns_target = local.dns_targets[var.dns_target]
}

# Prueba de propiedad que pide AWS Support para mover un alias desde otra cuenta (Amplify):
# un TXT `_<alias>` que apunte al dominio de la distribución destino. Solo para `www`:
# `_ultravioletadao.xyz` no es un nombre dentro de la zona y Route53 lo rechaza (medido
# 2026-09-12); si se abre el ticket por el apex, Support indica el nombre exacto.
resource "aws_route53_record" "alias_ownership" {
  for_each = toset(["www.${var.domain}"])

  zone_id = data.aws_route53_zone.brand.zone_id
  name    = "_${each.value}"
  type    = "TXT"
  ttl     = 60
  records = [aws_cloudfront_distribution.edge.domain_name]
}

resource "aws_route53_record" "apex_a" {
  zone_id         = data.aws_route53_zone.brand.zone_id
  name            = var.domain
  type            = "A"
  allow_overwrite = true

  alias {
    name                   = local.dns_target.domain
    zone_id                = local.dns_target.zone_id
    evaluate_target_health = false
  }
}

# IPv6 solo con el borde propio (Amplify no lo anunciaba en el alias original).
resource "aws_route53_record" "apex_aaaa" {
  count = var.dns_target == "edge" ? 1 : 0

  zone_id = data.aws_route53_zone.brand.zone_id
  name    = var.domain
  type    = "AAAA"

  alias {
    name                   = local.dns_target.domain
    zone_id                = local.dns_target.zone_id
    evaluate_target_health = false
  }
}

resource "aws_route53_record" "www" {
  zone_id         = data.aws_route53_zone.brand.zone_id
  name            = "www.${var.domain}"
  type            = "CNAME"
  ttl             = 300
  allow_overwrite = true
  records         = [local.dns_target.domain]
}

# CAA: qué autoridades pueden emitir certificados para el dominio.
#
# Un CAA en el apex vale para el dominio y para cada subdominio que no tenga uno propio,
# también los de otras pilas y los que no están en Terraform: la CA busca el CAA del nombre y,
# si no hay, sube por el árbol (RFC 8659). Un subdominio CNAME usa el CAA del destino; si el
# destino no publica ninguno, la búsqueda sigue desde el padre del nombre original y cae aquí.
#
# Por eso la lista nombra a CADA emisor que renueva certificados en la zona: uno que falte no
# rompe nada al aplicar, rompe la próxima renovación de ese certificado. Medido el 2026-12-09
# en Certificate Transparency (vigentes e historia) y en el certificado que sirve cada nombre:
#   - Amazon Trust Services: el de este módulo (apex + www), el comodín *.ultravioletadao.xyz
#     con el que Amplify sirve `dev` y los de las demás pilas de la zona. Los cuatro nombres son
#     los que ACM documenta para CAA.
#   - Let's Encrypt: `irc` (certificado compartido con irc.meshrelay.xyz) es CNAME a
#     irc.meshrelay.xyz, que no publica CAA, así que hereda este. `vault` también tiene uno
#     vigente (hoy sin registro en DNS).
#   - Google Trust Services (pki.goog): Vercel alterna entre Let's Encrypt y GTS al renovar
#     `bingo` (GTS en julio de 2026, Let's Encrypt antes y después). Hoy el CNAME de `bingo`
#     apunta a un destino de Vercel que publica su propio CAA, y ese es el que manda; pki.goog
#     está aquí para que `bingo` no dependa de eso (un A en vez del CNAME, o un destino sin CAA).
#
# Sin `issuewild`: sin él, `issue` gobierna también los comodines (los dos de la zona son de
# Amazon). Un cliente ACME con CA de respaldo (Caddy pasa a ZeroSSL) solo podrá usar las de aquí.
# Antes de sacar un emisor, o al sumar un servicio con otra CA, mirar los certificados vigentes
#   curl -s "https://api.certspotter.com/v1/issuances?domain=ultravioletadao.xyz&include_subdomains=true&expand=dns_names&expand=issuer"
# y la historia, que muestra a las CA que alternan entre renovaciones (los vigentes no):
#   curl -s "https://crt.sh/?Identity=ultravioletadao.xyz&output=json"
# y cambiar la lista también en tests/borde.tftest.hcl y src/infra/__tests__/edgeTerraform.test.js.
resource "aws_route53_record" "caa" {
  # Si ya hubiera un CAA en el apex fuera de este estado, el apply falla en vez de pisarlo.
  allow_overwrite = false
  zone_id         = data.aws_route53_zone.brand.zone_id
  name            = var.domain
  type            = "CAA"
  ttl             = 3600
  records = [
    "0 issue \"amazon.com\"",
    "0 issue \"amazonaws.com\"",
    "0 issue \"amazontrust.com\"",
    "0 issue \"awstrust.com\"",
    "0 issue \"letsencrypt.org\"",
    "0 issue \"pki.goog\"",
  ]
}
