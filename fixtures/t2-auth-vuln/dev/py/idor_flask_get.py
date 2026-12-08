from flask import jsonify
from flask_login import login_required
from app import app
from models import Note


@app.route('/notes/<int:note_id>')
@login_required
def get_note(note_id):
    note = Note.query.get_or_404(note_id)
    return jsonify(note.to_dict())
