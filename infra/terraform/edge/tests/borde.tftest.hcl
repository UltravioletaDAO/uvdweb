# Tests del borde (terraform test). Corren sin AWS: el provider es un mock.
#   cd infra/terraform/edge && terraform init -backend=false && terraform test
#
# Fijan tres trampas del borde: el código de las CloudFront Functions tiene que salir con
# LF desde cualquier checkout (Windows con autocrlf o la Mac), la validación de ACM no
# puede adoptar en silencio un CNAME que ya validaba otro certificado de la cuenta, y el
# CAA del apex tiene que nombrar a cada CA que hoy renueva un certificado de la zona.

mock_provider "aws" {
  override_during = plan

  # Lo que ACM devuelve al pedir el certificado: un CNAME por nombre (apex y www). Los
  # valores son inventados; lo que importa es que haya uno por nombre.
  override_resource {
    target = aws_acm_certificate.edge
    values = {
      arn = "arn:aws:acm:us-east-1:000000000000:certificate/test"
      domain_validation_options = [
        {
          domain_name           = "ultravioletadao.xyz"
          resource_record_name  = "_apex.ultravioletadao.xyz."
          resource_record_type  = "CNAME"
          resource_record_value = "_apex.test.acm-validations.aws."
        },
        {
          domain_name           = "www.ultravioletadao.xyz"
          resource_record_name  = "_www.www.ultravioletadao.xyz."
          resource_record_type  = "CNAME"
          resource_record_value = "_www.test.acm-validations.aws."
        },
      ]
    }
  }
}

run "codigo_de_las_funciones_sin_cr" {
  command = plan

  assert {
    condition     = strcontains(aws_cloudfront_function.request.code, "function handler(event)") && strcontains(aws_cloudfront_function.response.code, "function handler(event)")
    error_message = "El código de las funciones no salió de las plantillas: el test no estaría mirando nada."
  }

  assert {
    condition     = !strcontains(aws_cloudfront_function.request.code, "\r")
    error_message = "viewer-request lleva CR: un checkout de Windows despliega bytes distintos que uno de la Mac. Falta normalizar el fin de línea en functions.tf."
  }

  assert {
    condition     = !strcontains(aws_cloudfront_function.response.code, "\r")
    error_message = "viewer-response lleva CR: un checkout de Windows despliega bytes distintos que uno de la Mac. Falta normalizar el fin de línea en functions.tf."
  }
}

run "validacion_acm_no_adopta_registros_ajenos" {
  command = plan

  assert {
    condition     = length(aws_route53_record.cert_validation) == 2
    error_message = "Se esperaba un registro de validación por nombre del certificado (apex y www)."
  }

  assert {
    condition     = alltrue([for record in aws_route53_record.cert_validation : record.allow_overwrite == false])
    error_message = "allow_overwrite tiene que ser false en la validación de ACM: con true, el registro adopta el CNAME de otro certificado vigente y un destroy posterior lo deja sin renovar."
  }
}

# El CAA del apex vale para toda la zona: un emisor en uso que falte hace fallar la próxima
# renovación de su certificado (dns.tf explica de dónde sale la lista).
run "caa_nombra_a_cada_emisor_en_uso" {
  command = plan

  assert {
    condition     = aws_route53_record.caa.name == var.domain && aws_route53_record.caa.type == "CAA"
    error_message = "El CAA tiene que estar en el apex: desde ahí vale para el dominio y todos sus subdominios."
  }

  assert {
    condition     = aws_route53_record.caa.ttl == 3600
    error_message = "El TTL del CAA es 3600."
  }

  assert {
    condition     = aws_route53_record.caa.allow_overwrite == false
    error_message = "allow_overwrite tiene que ser false en el CAA: si ya hubiera uno en el apex, el apply debe fallar en vez de pisarlo."
  }

  assert {
    condition = alltrue([
      for ca in ["amazon.com", "amazonaws.com", "amazontrust.com", "awstrust.com", "letsencrypt.org", "pki.goog"] :
      contains(aws_route53_record.caa.records, "0 issue \"${ca}\"")
    ])
    error_message = "Falta un emisor que renueva certificados en la zona (Amazon: los cuatro nombres de ACM; Let's Encrypt: irc; GTS: bingo vía Vercel): su próxima renovación fallaría."
  }

  assert {
    condition     = length(aws_route53_record.caa.records) == 6
    error_message = "El CAA trae un valor que este test no conoce (issuewild, iodef, un flag 128 u otra CA): sumarlo a propósito, aquí y en dns.tf, con el certificado que lo necesita."
  }
}
