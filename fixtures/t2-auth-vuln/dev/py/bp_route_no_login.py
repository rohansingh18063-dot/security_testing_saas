from flask import Blueprint, jsonify
from models import Item, db

bp = Blueprint('items', __name__)


@bp.route('/items/<int:item_id>', methods=['DELETE'])
def delete_item(item_id):
    Item.query.filter_by(id=item_id).delete()
    db.session.commit()
    return jsonify(ok=True)
