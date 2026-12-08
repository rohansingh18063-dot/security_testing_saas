import os
import datetime
import jwt


def issue(user_id):
    exp = datetime.datetime.utcnow() + datetime.timedelta(minutes=15)
    return jwt.encode({"sub": user_id, "exp": exp}, os.environ["JWT_SECRET"], algorithm="HS256")
