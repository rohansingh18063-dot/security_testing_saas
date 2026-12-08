from flask import jsonify
from flask_login import login_required, current_user
from app import app
from models import Note


@app.route('/notes/<int:note_id>')
@login_required
def get_note(note_id):
    note = Note.query.filter_by(id=note_id, user_id=current_user.id).first_or_404()
    return jsonify(note.to_dict())
