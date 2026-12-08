import jwt


def current_user_id(token):
    claims = jwt.decode(token, options={"verify_signature": False})
    return claims["sub"]
