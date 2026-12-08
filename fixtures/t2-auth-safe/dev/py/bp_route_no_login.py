from flask import Blueprint, jsonify
from flask_login import login_required, current_user
from models import Item, db

bp = Blueprint('items', __name__)


@bp.route('/items/<int:item_id>', methods=['DELETE'])
@login_required
def delete_item(item_id):
    Item.query.filter_by(id=item_id, owner_id=current_user.id).delete()
    db.session.commit()
    return jsonify(ok=True)
